import crypto from 'node:crypto';
import { google } from 'googleapis';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import nodemailer from 'nodemailer';
import { getEnv } from '../configs/env.mjs';
import { BriefVersion } from '../models/BriefVersion.mjs';
import { Project } from '../models/Project.mjs';
import { User } from '../models/User.mjs';
import { AppError } from '../utils/AppError.mjs';
import { decryptToken, encryptToken } from '../utils/crypto.mjs';
import { stripEmailReply } from '../utils/emailParser.mjs';
import { formatQuestionForClientText } from '../utils/questionFormatter.mjs';
import { logError, logInfo } from '../utils/logger.mjs';
import { createMessage } from './messageService.mjs';
import { generateBriefPdfBuffer } from './pdfService.mjs';
import { formatProject } from './projectService.mjs';

export const GMAIL_STATE_COOKIE = 'briefready_gmail_state';

let customFactory = null;

export function setGmailClientFactory(factoryFn) {
  customFactory = factoryFn;
}

export function resetGmailClientFactory() {
  customFactory = null;
}

export function isGmailConfigured() {
  const env = getEnv();
  return Boolean(
    env.GMAIL_CLIENT_ID &&
      env.GMAIL_CLIENT_SECRET &&
      env.GMAIL_REDIRECT_URI &&
      env.TOKEN_ENCRYPTION_KEY
  );
}

function createOAuthClient() {
  const env = getEnv();
  if (customFactory?.createOAuthClient) {
    return customFactory.createOAuthClient(env);
  }
  if (!isGmailConfigured()) {
    throw new AppError(
      503,
      'CONNECTOR_NOT_CONFIGURED',
      'Gmail OAuth credentials or TOKEN_ENCRYPTION_KEY are not configured'
    );
  }
  return new google.auth.OAuth2(
    env.GMAIL_CLIENT_ID,
    env.GMAIL_CLIENT_SECRET,
    env.GMAIL_REDIRECT_URI
  );
}

function createGmailApi(authClient) {
  if (customFactory?.createGmailApi) {
    return customFactory.createGmailApi(authClient);
  }
  return google.gmail({ version: 'v1', auth: authClient });
}

function parseEmailAddress(headerVal = '') {
  const match = String(headerVal).match(/<([^>]+)>/);
  const email = (match ? match[1] : String(headerVal)).trim().toLowerCase();
  const name = match ? headerVal.replace(/<[^>]+>/, '').replace(/"/g, '').trim() : '';
  return { email, name };
}

function getHeader(headers = [], targetName) {
  const found = headers.find(
    (h) => String(h.name || '').toLowerCase() === targetName.toLowerCase()
  );
  return found?.value || '';
}

function decodeBase64Url(data = '') {
  if (!data) return '';
  const normalized = data.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normalized, 'base64').toString('utf8');
}

function extractMessageBody(payload) {
  if (!payload) return '';

  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }

  if (Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      const text = extractMessageBody(part);
      if (text) return text;
    }
  }

  if (payload.mimeType === 'text/html' && payload.body?.data) {
    const html = decodeBase64Url(payload.body.data);
    return html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .trim();
  }

  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }

  return '';
}

function isTokenExpiredError(err) {
  const status = err?.code || err?.status || err?.response?.status;
  const msg = String(err?.message || err?.response?.data?.error || '').toLowerCase();
  return (
    status === 401 ||
    msg.includes('invalid_grant') ||
    msg.includes('expired') ||
    msg.includes('revoked') ||
    msg.includes('invalid credentials')
  );
}

async function getUserGmailClient(userId) {
  const env = getEnv();
  if (!isGmailConfigured() && !customFactory) {
    throw new AppError(
      503,
      'CONNECTOR_NOT_CONFIGURED',
      'Gmail OAuth is not configured'
    );
  }

  const user = await User.findById(userId).select('+gmailAuth');
  if (!user) {
    throw new AppError(401, 'UNAUTHORIZED', 'User not found');
  }

  const authData = user.gmailAuth;
  if (
    !authData ||
    (!authData.encryptedAccessToken && !authData.encryptedRefreshToken)
  ) {
    throw new AppError(
      400,
      'GMAIL_NOT_CONNECTED',
      'Gmail account is not connected'
    );
  }

  if (authData.needsReconnect) {
    throw new AppError(
      401,
      'GMAIL_RECONNECT_REQUIRED',
      'Gmail connection expired. Click Reconnect to sign in again.'
    );
  }

  const accessToken = decryptToken(
    authData.encryptedAccessToken,
    env.TOKEN_ENCRYPTION_KEY
  );
  const refreshToken = decryptToken(
    authData.encryptedRefreshToken,
    env.TOKEN_ENCRYPTION_KEY
  );

  // If access token is expired and there is no refresh token, require reconnect
  if (
    authData.expiryDate &&
    Date.now() >= authData.expiryDate - 30000 &&
    !refreshToken
  ) {
    user.gmailAuth.needsReconnect = true;
    await user.save();
    throw new AppError(
      401,
      'GMAIL_RECONNECT_REQUIRED',
      'Gmail connection expired. Click Reconnect to sign in again.'
    );
  }

  const oauth2Client = createOAuthClient();
  oauth2Client.setCredentials({
    access_token: accessToken,
    refresh_token: refreshToken || undefined,
    expiry_date: authData.expiryDate || undefined,
  });

  if (typeof oauth2Client.on === 'function') {
    oauth2Client.on('tokens', async (tokens) => {
      try {
        const update = {
          'gmailAuth.needsReconnect': false,
        };
        if (tokens.access_token) {
          update['gmailAuth.encryptedAccessToken'] = encryptToken(
            tokens.access_token,
            env.TOKEN_ENCRYPTION_KEY
          );
        }
        if (tokens.refresh_token) {
          update['gmailAuth.encryptedRefreshToken'] = encryptToken(
            tokens.refresh_token,
            env.TOKEN_ENCRYPTION_KEY
          );
        }
        if (tokens.expiry_date) {
          update['gmailAuth.expiryDate'] = tokens.expiry_date;
        }
        await User.updateOne({ _id: userId }, { $set: update });
      } catch {
        // non-fatal token cache refresh failure
      }
    });
  }

  return {
    user,
    oauth2Client,
    gmail: createGmailApi(oauth2Client),
  };
}

async function runWithReconnectGuard(user, fn) {
  try {
    return await fn();
  } catch (err) {
    if (isTokenExpiredError(err)) {
      user.gmailAuth.needsReconnect = true;
      await user.save();
      logError('gmail_token_expired', {
        userId: user._id.toString(),
        connector: 'gmail',
        errorCode: 'GMAIL_RECONNECT_REQUIRED',
      });
      throw new AppError(
        401,
        'GMAIL_RECONNECT_REQUIRED',
        'Gmail access token expired or was revoked. Click Reconnect.'
      );
    }
    throw err;
  }
}

export async function getGmailStatus(userId, projectId = null) {
  const configured = isGmailConfigured() || Boolean(customFactory);
  const user = await User.findById(userId).select('+gmailAuth').lean();
  const authData = user?.gmailAuth || {};
  const connected = Boolean(
    authData.encryptedAccessToken || authData.encryptedRefreshToken
  );

  let projectInfo = null;
  if (projectId) {
    if (!mongoose.Types.ObjectId.isValid(projectId)) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
    }
    const project = await Project.findOne({
      _id: projectId,
      owner: userId,
    }).lean();
    if (!project) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
    }
    projectInfo = {
      threadId: project.channelLinks?.gmailThreadId || null,
      subject: project.channelLinks?.gmailSubject || null,
      clientEmail: project.channelLinks?.gmailClientEmail || null,
      lastSyncAt: project.channelLinks?.gmailLastSyncAt || null,
      lastDelivery:
        project.lastDelivery?.channel === 'gmail' ? project.lastDelivery : null,
    };
  }

  return {
    configured,
    connected,
    email: authData.email || null,
    needsReconnect: Boolean(authData.needsReconnect),
    connectedAt: authData.connectedAt || null,
    project: projectInfo,
  };
}

export function createGmailAuthUrl(userId, projectId = null) {
  const env = getEnv();
  const oauth2Client = createOAuthClient();
  const nonce = crypto.randomBytes(16).toString('hex');

  const state = jwt.sign(
    {
      sub: userId,
      projectId: projectId || null,
      nonce,
      purpose: 'gmail_oauth',
    },
    env.JWT_SECRET,
    { expiresIn: '10m' }
  );

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.send',
    ],
    state,
  });

  return { authUrl, state, nonce };
}

export async function handleGmailOAuthCallback({
  code,
  state,
  cookieNonce,
  errorParam,
}) {
  const env = getEnv();

  if (errorParam) {
    throw new AppError(400, 'GMAIL_OAUTH_DENIED', `Google sign-in cancelled: ${errorParam}`);
  }
  if (!code || !state) {
    throw new AppError(400, 'INVALID_OAUTH_STATE', 'Missing OAuth code or state');
  }

  let decoded;
  try {
    decoded = jwt.verify(state, env.JWT_SECRET);
  } catch {
    throw new AppError(400, 'INVALID_OAUTH_STATE', 'Invalid or expired OAuth state');
  }

  if (
    decoded.purpose !== 'gmail_oauth' ||
    !cookieNonce ||
    decoded.nonce !== cookieNonce
  ) {
    throw new AppError(400, 'INVALID_OAUTH_STATE', 'OAuth state verification failed');
  }

  const oauth2Client = createOAuthClient();
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);

  const gmail = createGmailApi(oauth2Client);
  const profile = await gmail.users.getProfile({ userId: 'me' });
  const email = (profile.data?.emailAddress || '').toLowerCase();

  const user = await User.findById(decoded.sub).select('+gmailAuth');
  if (!user) {
    throw new AppError(401, 'UNAUTHORIZED', 'User not found');
  }

  const existingRefresh = user.gmailAuth?.encryptedRefreshToken || null;

  user.gmailAuth = {
    email,
    encryptedAccessToken: tokens.access_token
      ? encryptToken(tokens.access_token, env.TOKEN_ENCRYPTION_KEY)
      : null,
    encryptedRefreshToken: tokens.refresh_token
      ? encryptToken(tokens.refresh_token, env.TOKEN_ENCRYPTION_KEY)
      : existingRefresh,
    expiryDate: tokens.expiry_date || null,
    needsReconnect: false,
    connectedAt: new Date(),
  };
  await user.save();

  logInfo('gmail_connected', {
    userId: user._id.toString(),
    connector: 'gmail',
  });

  const redirectPath = decoded.projectId
    ? `/projects/${decoded.projectId}?gmail=connected`
    : '/dashboard?gmail=connected';

  return {
    email,
    redirectUrl: `${env.FRONTEND_URL.replace(/\/+$/, '')}${redirectPath}`,
  };
}

export async function disconnectGmail(userId) {
  const env = getEnv();
  const user = await User.findById(userId).select('+gmailAuth');
  if (!user) {
    throw new AppError(401, 'UNAUTHORIZED', 'User not found');
  }

  const authData = user.gmailAuth;
  if (authData && (isGmailConfigured() || customFactory)) {
    try {
      const oauth2Client = createOAuthClient();
      const refreshToken = decryptToken(
        authData.encryptedRefreshToken,
        env.TOKEN_ENCRYPTION_KEY
      );
      const accessToken = decryptToken(
        authData.encryptedAccessToken,
        env.TOKEN_ENCRYPTION_KEY
      );
      const tokenToRevoke = refreshToken || accessToken;
      if (tokenToRevoke && typeof oauth2Client.revokeToken === 'function') {
        await oauth2Client.revokeToken(tokenToRevoke);
      }
    } catch {
      // Proceed to delete local tokens even if already expired/revoked
    }
  }

  user.gmailAuth = {
    email: null,
    encryptedAccessToken: null,
    encryptedRefreshToken: null,
    expiryDate: null,
    needsReconnect: false,
    connectedAt: null,
  };
  await user.save();

  await Project.updateMany(
    { owner: user._id, 'autoClarify.enabled': true },
    {
      $set: {
        'autoClarify.enabled': false,
        'autoClarify.status': 'paused',
        'autoClarify.pauseCode': 'GMAIL_DISCONNECTED',
        'autoClarify.pauseReason': 'Gmail account disconnected — Auto Clarify paused.',
        'autoClarify.awaitingReply': false,
      },
    }
  );

  logInfo('gmail_disconnected', {
    userId: user._id.toString(),
    connector: 'gmail',
  });

  return { disconnected: true };
}

export async function listRecentGmailThreads(ownerId, projectId) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOne({ _id: projectId, owner: ownerId }).lean();
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  const { user, gmail } = await getUserGmailClient(ownerId);

  return runWithReconnectGuard(user, async () => {
    const listRes = await gmail.users.threads.list({
      userId: 'me',
      maxResults: 15,
    });
    const threadSummaries = listRes.data?.threads || [];
    const results = [];

    for (const item of threadSummaries) {
      const threadRes = await gmail.users.threads.get({
        userId: 'me',
        id: item.id,
        format: 'metadata',
        metadataHeaders: ['Subject', 'From', 'Date'],
      });
      const messages = threadRes.data?.messages || [];
      const firstHeaders = messages[0]?.payload?.headers || [];
      const lastHeaders = messages[messages.length - 1]?.payload?.headers || [];

      const subject = getHeader(firstHeaders, 'Subject') || '(No subject)';
      const fromHeader = getHeader(lastHeaders, 'From') || getHeader(firstHeaders, 'From');
      const dateHeader = getHeader(lastHeaders, 'Date') || getHeader(firstHeaders, 'Date');
      const { email, name } = parseEmailAddress(fromHeader);

      results.push({
        threadId: item.id,
        subject,
        snippet: threadRes.data?.snippet || item.snippet || '',
        fromEmail: email,
        fromName: name || email,
        date: dateHeader,
        messageCount: messages.length,
      });
    }

    return results;
  });
}

export async function selectGmailThread(ownerId, projectId, threadId) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOne({ _id: projectId, owner: ownerId });
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  const { user, gmail } = await getUserGmailClient(ownerId);
  const myEmail = (user.gmailAuth?.email || '').toLowerCase();

  const threadRes = await runWithReconnectGuard(user, () =>
    gmail.users.threads.get({
      userId: 'me',
      id: threadId,
      format: 'metadata',
      metadataHeaders: ['Subject', 'From', 'Reply-To'],
    })
  );

  const messages = threadRes.data?.messages || [];
  if (messages.length === 0) {
    throw new AppError(404, 'GMAIL_THREAD_NOT_FOUND', 'Selected Gmail thread is empty or missing');
  }

  const firstHeaders = messages[0].payload?.headers || [];
  const subject = getHeader(firstHeaders, 'Subject') || project.title;

  let clientEmail = '';
  for (const msg of messages) {
    const headers = msg.payload?.headers || [];
    const replyTo = getHeader(headers, 'Reply-To');
    const from = getHeader(headers, 'From');
    const candidate = parseEmailAddress(replyTo || from).email;
    if (candidate && candidate !== myEmail) {
      clientEmail = candidate;
      break;
    }
  }
  if (!clientEmail) {
    clientEmail = parseEmailAddress(getHeader(firstHeaders, 'From')).email;
  }

  project.channelLinks = {
    ...(project.channelLinks?.toObject?.() || project.channelLinks || {}),
    gmailThreadId: threadId,
    gmailSubject: subject,
    gmailClientEmail: clientEmail || null,
    gmailLastSyncAt: null,
  };
  await project.save();

  logInfo('gmail_thread_selected', {
    projectId: project._id.toString(),
    connector: 'gmail',
    threadId,
  });

  return formatProject(project);
}

export async function unlinkGmailThread(ownerId, projectId) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOneAndUpdate(
    { _id: projectId, owner: ownerId },
    {
      $set: {
        'channelLinks.gmailThreadId': null,
        'channelLinks.gmailSubject': null,
        'channelLinks.gmailClientEmail': null,
        'channelLinks.gmailLastSyncAt': null,
        'autoClarify.enabled': false,
        'autoClarify.status': 'paused',
        'autoClarify.pauseCode': 'CONNECTOR_UNLINKED',
        'autoClarify.pauseReason': 'Gmail thread was unlinked.',
        'autoClarify.awaitingReply': false,
      },
    },
    { new: true }
  ).lean();

  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  return formatProject(project);
}

export function classifyIgnoredGmailMessage({
  headers = [],
  senderEmail = '',
  myEmail = '',
  allowedClientEmail = '',
  payload = null,
  labelIds = [],
}) {
  const emailLow = String(senderEmail || '').toLowerCase();
  const mineLow = String(myEmail || '').toLowerCase();
  const allowedLow = String(allowedClientEmail || '').toLowerCase();

  if (Array.isArray(labelIds) && labelIds.includes('SENT')) {
    return 'own_email';
  }
  if (!emailLow || (mineLow && emailLow === mineLow)) {
    return 'own_email';
  }

  // Bounces (mailer-daemon, postmaster, delivery status reports)
  const returnPath = getHeader(headers, 'Return-Path').trim();
  const failedRecipients = getHeader(headers, 'X-Failed-Recipients').trim();
  const subject = getHeader(headers, 'Subject').trim();
  const contentType = String(payload?.mimeType || getHeader(headers, 'Content-Type')).toLowerCase();
  if (
    emailLow.includes('mailer-daemon@') ||
    emailLow.includes('postmaster@') ||
    emailLow.includes('mail-delivery') ||
    Boolean(failedRecipients) ||
    returnPath === '<>' ||
    contentType.includes('multipart/report') ||
    contentType.includes('delivery-status') ||
    /\b(?:delivery status notification|undeliverable|mail delivery failed|returned mail)\b/i.test(
      subject
    )
  ) {
    return 'bounce';
  }

  // Other senders outside the bound client address
  if (allowedLow && emailLow !== allowedLow) {
    return 'other_sender';
  }

  // Automated out-of-office / auto-replies
  const autoSubmitted = getHeader(headers, 'Auto-Submitted').trim().toLowerCase();
  const precedence = getHeader(headers, 'Precedence').trim().toLowerCase();
  const autoSuppress = getHeader(headers, 'X-Auto-Response-Suppress').trim();
  if (
    (autoSubmitted && autoSubmitted !== 'no') ||
    ['bulk', 'auto_reply', 'junk', 'list'].includes(precedence) ||
    Boolean(autoSuppress) ||
    /^(?:automatic reply|auto[- ]?reply|out of office):/i.test(subject)
  ) {
    return 'auto_reply';
  }

  return null;
}

export async function syncGmailThreadReplies(ownerId, projectId, options = {}) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOne({ _id: projectId, owner: ownerId });
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  const threadId = project.channelLinks?.gmailThreadId;
  if (!threadId) {
    throw new AppError(
      400,
      'CONNECTOR_NOT_LINKED',
      'Select a Gmail thread before syncing replies'
    );
  }

  const { user, gmail } = await getUserGmailClient(ownerId);
  const myEmail = (user.gmailAuth?.email || '').toLowerCase();
  const allowedClientEmail = (
    project.channelLinks?.gmailClientEmail || ''
  ).toLowerCase();

  // Strictly read ONLY the bound threadId
  const threadRes = await runWithReconnectGuard(user, () =>
    gmail.users.threads.get({
      userId: 'me',
      id: threadId,
      format: 'full',
    })
  );

  const threadMessages = threadRes.data?.messages || [];
  const skipIds = options.skipIds instanceof Set ? options.skipIds : new Set();
  const visitedIds = [];
  const skipReasons = [];
  let syncedCount = 0;
  let skippedCount = 0;
  const imported = [];

  for (const gmailMsg of threadMessages) {
    if (gmailMsg.id) {
      if (skipIds.has(gmailMsg.id)) {
        skippedCount += 1;
        continue;
      }
      visitedIds.push(gmailMsg.id);
    }

    const headers = gmailMsg.payload?.headers || [];
    const fromHeader = getHeader(headers, 'From');
    const dateHeader = getHeader(headers, 'Date');
    const senderEmail = parseEmailAddress(fromHeader).email;

    const ignoreReason = classifyIgnoredGmailMessage({
      headers,
      senderEmail,
      myEmail,
      allowedClientEmail,
      payload: gmailMsg.payload,
      labelIds: gmailMsg.labelIds,
    });
    if (ignoreReason) {
      skippedCount += 1;
      skipReasons.push(ignoreReason);
      continue;
    }

    const rawBody = extractMessageBody(gmailMsg.payload);
    if (!rawBody || !rawBody.trim()) {
      skippedCount += 1;
      continue;
    }

    const { cleanedText, originalText } = stripEmailReply(rawBody);
    const parsedHeaderDate = dateHeader ? new Date(dateHeader) : null;
    const sentAt =
      parsedHeaderDate && !Number.isNaN(parsedHeaderDate.getTime())
        ? parsedHeaderDate.toISOString()
        : gmailMsg.internalDate && !Number.isNaN(Number(gmailMsg.internalDate))
          ? new Date(Number(gmailMsg.internalDate)).toISOString()
          : new Date().toISOString();

    // Feeds the exact same createMessage service as manual paste (batching AI analysis if requested)
    const res = await createMessage(
      ownerId,
      projectId,
      {
        sender: 'client',
        channel: 'gmail',
        text: cleanedText,
        rawText: originalText,
        externalId: `gmail-${gmailMsg.id}`,
        sentAt,
      },
      { skipAutoAnalyze: Boolean(options.skipAutoAnalyze) }
    );

    if (res.duplicate) {
      skippedCount += 1;
      skipReasons.push('duplicate');
    } else {
      syncedCount += 1;
      imported.push(res.message);
    }
  }

  const now = new Date();
  await Project.updateOne(
    { _id: projectId },
    { $set: { 'channelLinks.gmailLastSyncAt': now } }
  );
  const refreshed = await Project.findById(projectId).lean();

  logInfo('gmail_thread_synced', {
    projectId: project._id.toString(),
    connector: 'gmail',
    threadId,
    syncedCount,
  });

  return {
    syncedCount,
    skippedCount,
    lastSyncAt: now,
    imported,
    visitedIds,
    skipReasons,
    project: formatProject(refreshed),
  };
}

async function buildMimeEmailRaw({
  from,
  to,
  subject,
  text,
  inReplyTo,
  references,
  attachment,
}) {
  const transport = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: 'unix',
  });

  const mailOptions = {
    from,
    to,
    subject,
    text,
    headers: {
      ...(inReplyTo ? { 'In-Reply-To': inReplyTo } : {}),
      ...(references ? { References: references } : {}),
    },
    ...(attachment ? { attachments: [attachment] } : {}),
  };

  const info = await transport.sendMail(mailOptions);
  return info.message.toString('base64url');
}

function classifyGmailSendError(err) {
  if (err?.code === 'GMAIL_RECONNECT_REQUIRED' || isTokenExpiredError(err)) {
    return {
      statusCode: 401,
      code: 'GMAIL_RECONNECT_REQUIRED',
      message: 'Gmail login expired — click Reconnect and retry sending.',
    };
  }
  const status = err?.code || err?.status || err?.response?.status;
  const raw = String(err?.message || err?.response?.data?.error || '').toLowerCase();
  if (
    status === 403 ||
    raw.includes('insufficient') ||
    raw.includes('permission') ||
    raw.includes('scope')
  ) {
    return {
      statusCode: 403,
      code: 'GMAIL_PERMISSION_DENIED',
      message: 'Missing Gmail send permission — reconnect Gmail and grant email send access.',
    };
  }
  if (err instanceof AppError && err.statusCode < 500) {
    return {
      statusCode: err.statusCode,
      code: err.code,
      message: err.message,
    };
  }
  return {
    statusCode: 502,
    code: 'GMAIL_SEND_FAILED',
    message: 'Failed to send via Gmail — check connection and try again.',
  };
}

export async function sendViaGmail(
  ownerId,
  projectId,
  { type, confirmRecipient, version }
) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  const lockedProject = await Project.findOneAndUpdate(
    {
      _id: projectId,
      owner: ownerId,
      sendingInProgress: { $ne: true },
    },
    { $set: { sendingInProgress: true } },
    { new: true }
  );

  if (!lockedProject) {
    const existing = await Project.findOne({
      _id: projectId,
      owner: ownerId,
    }).lean();
    if (!existing) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
    }
    throw new AppError(
      409,
      'SEND_IN_PROGRESS',
      'A message send is already in progress for this project'
    );
  }

  try {
    const project = lockedProject;
    const threadId = project.channelLinks?.gmailThreadId;
    const boundClientEmail = project.channelLinks?.gmailClientEmail;
    if (!threadId || !boundClientEmail) {
      throw new AppError(
        400,
        'CONNECTOR_NOT_LINKED',
        'Select a Gmail thread with a client email before sending'
      );
    }

    if (
      confirmRecipient.trim().toLowerCase() !== boundClientEmail.trim().toLowerCase()
    ) {
      throw new AppError(
        400,
        'UNAUTHORIZED_RECIPIENT',
        `Recipient must match the bound thread client address (${boundClientEmail})`
      );
    }

    const deliveryId = crypto.randomBytes(8).toString('hex');

    let unsentApproved = [];
    let targetBrief = null;

    if (type === 'questions') {
      const allQuestions = project.pendingQuestions || [];
      const approvedQuestions = allQuestions.filter((q) => q.approved === true);
      if (approvedQuestions.length === 0) {
        throw new AppError(
          400,
          'NO_APPROVED_QUESTIONS',
          'Nothing sent: approve at least one question before sending'
        );
      }
      unsentApproved = approvedQuestions.filter((q) => q.status !== 'sent');
      if (unsentApproved.length === 0) {
        throw new AppError(
          400,
          'NO_UNSENT_APPROVED_QUESTIONS',
          'All approved questions have already been sent.'
        );
      }
    } else {
      targetBrief = version
        ? await BriefVersion.findOne({ project: projectId, version }).lean()
        : await BriefVersion.findOne({ project: projectId })
            .sort({ version: -1 })
            .lean();

      if (!targetBrief) {
        throw new AppError(
          404,
          'BRIEF_VERSION_NOT_FOUND',
          'No brief version exists yet to send'
        );
      }
    }

    try {
      const { user, gmail } = await getUserGmailClient(ownerId);
      const fromEmail = user.gmailAuth?.email || 'me';
      const baseSubject = project.channelLinks?.gmailSubject || project.title;
      const replySubject = /^re:/i.test(baseSubject)
        ? baseSubject
        : `Re: ${baseSubject}`;

      // Fetch thread metadata for In-Reply-To header
      const threadMeta = await runWithReconnectGuard(user, () =>
        gmail.users.threads.get({
          userId: 'me',
          id: threadId,
          format: 'metadata',
          metadataHeaders: ['Message-ID', 'References'],
        })
      );
      const metaMsgs = threadMeta.data?.messages || [];
      const lastMsgHeaders = metaMsgs[metaMsgs.length - 1]?.payload?.headers || [];
      const lastMessageId = getHeader(lastMsgHeaders, 'Message-ID');
      const existingRefs = getHeader(lastMsgHeaders, 'References');
      const references = [existingRefs, lastMessageId].filter(Boolean).join(' ');

      if (type === 'questions') {
        const unsentIds = new Set(unsentApproved.map((q) => q.id));
        const bodyText = [
          `Hi ${project.clientName},`,
          '',
          `To finalize the project brief for "${project.title}", could you reply to this email with answers to these questions?`,
          '',
          ...unsentApproved.map((q, idx) => formatQuestionForClientText(q, { index: idx + 1 })),
          '',
          'Thank you!',
        ].join('\n');

        const raw = await buildMimeEmailRaw({
          from: fromEmail,
          to: boundClientEmail,
          subject: replySubject,
          text: bodyText,
          inReplyTo: lastMessageId,
          references,
        });

        await runWithReconnectGuard(user, () =>
          gmail.users.messages.send({
            userId: 'me',
            requestBody: { raw, threadId },
          })
        );

        const now = new Date();
        project.pendingQuestions = project.pendingQuestions.map((q) => {
          const plain = typeof q.toObject === 'function' ? q.toObject() : { ...q };
          if (unsentIds.has(plain.id)) {
            return {
              ...plain,
              status: 'sent',
              sentAt: now,
              sentChannel: 'gmail',
              sentRecipient: boundClientEmail,
            };
          }
          return plain;
        });
        project.stage = 'wait';
        project.lastDelivery = {
          id: deliveryId,
          channel: 'gmail',
          type: 'questions',
          recipient: boundClientEmail,
          status: 'sent',
          version: null,
          errorCode: null,
          errorMessage: null,
          sentAt: now,
        };
        await project.save();

        logInfo('gmail_questions_sent', {
          projectId: project._id.toString(),
          connector: 'gmail',
          threadId,
          deliveryId,
          count: unsentApproved.length,
        });

        return {
          sent: true,
          delivery: project.lastDelivery,
          project: formatProject(project),
        };
      }

      // Send Client Brief PDF only (never internal Developer Pack) inside the bound Gmail thread
      const pdfBuffer = await generateBriefPdfBuffer(
        ownerId,
        projectId,
        targetBrief.version,
        { part: 'client' }
      );

      const bodyText = [
        `Hi ${project.clientName},`,
        '',
        `Attached is Project Brief v${targetBrief.version} for "${project.title}".`,
        'Please reply in this thread to confirm approval of this version or share any requested changes.',
        '',
        'Thank you!',
      ].join('\n');

      const raw = await buildMimeEmailRaw({
        from: fromEmail,
        to: boundClientEmail,
        subject: replySubject,
        text: bodyText,
        inReplyTo: lastMessageId,
        references,
        attachment: {
          filename: `brief-${projectId}-v${targetBrief.version}.pdf`,
          content: pdfBuffer,
          contentType: 'application/pdf',
        },
      });

      await runWithReconnectGuard(user, () =>
        gmail.users.messages.send({
          userId: 'me',
          requestBody: { raw, threadId },
        })
      );

      project.lastDelivery = {
        id: deliveryId,
        channel: 'gmail',
        type: 'brief_pdf',
        recipient: boundClientEmail,
        status: 'sent',
        version: targetBrief.version,
        errorCode: null,
        errorMessage: null,
        sentAt: new Date(),
      };
      await project.save();

      logInfo('gmail_pdf_sent', {
        projectId: project._id.toString(),
        connector: 'gmail',
        threadId,
        version: targetBrief.version,
        deliveryId,
      });

      return {
        sent: true,
        delivery: project.lastDelivery,
        project: formatProject(project),
      };
    } catch (err) {
      const mapped = classifyGmailSendError(err);
      project.lastDelivery = {
        id: deliveryId,
        channel: 'gmail',
        type,
        recipient: boundClientEmail,
        status: 'failed',
        version: targetBrief?.version || null,
        errorCode: mapped.code,
        errorMessage: mapped.message,
        sentAt: new Date(),
      };
      await project.save();

      logError('gmail_send_failed', {
        projectId: project._id.toString(),
        connector: 'gmail',
        deliveryId,
        errorCode: mapped.code,
        statusCode: mapped.statusCode,
      });

      throw new AppError(mapped.statusCode, mapped.code, mapped.message);
    }
  } finally {
    await Project.updateOne(
      { _id: projectId },
      { $set: { sendingInProgress: false } }
    );
  }
}

export async function sendAutoClarifyQuestionEmail(
  ownerId,
  projectId,
  { bodyText, questionIndex = 1 }
) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  const lockedProject = await Project.findOneAndUpdate(
    {
      _id: projectId,
      owner: ownerId,
      sendingInProgress: { $ne: true },
    },
    { $set: { sendingInProgress: true } },
    { new: true }
  );

  if (!lockedProject) {
    const existing = await Project.findOne({ _id: projectId, owner: ownerId }).lean();
    if (!existing) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
    }
    throw new AppError(
      409,
      'SEND_IN_PROGRESS',
      'A message send is already in progress for this project'
    );
  }

  const project = lockedProject;
  const threadId = project.channelLinks?.gmailThreadId;
  const boundClientEmail = project.channelLinks?.gmailClientEmail;
  const confirmedRecipient = project.autoClarify?.confirmedRecipient;
  const deliveryId = crypto.randomBytes(8).toString('hex');

  try {
    if (!threadId || !boundClientEmail) {
      throw new AppError(
        400,
        'CONNECTOR_NOT_LINKED',
        'Select a Gmail thread with a client email before sending'
      );
    }
    if (
      !confirmedRecipient ||
      confirmedRecipient.trim().toLowerCase() !== boundClientEmail.trim().toLowerCase()
    ) {
      throw new AppError(
        400,
        'UNAUTHORIZED_RECIPIENT',
        'Recipient mismatch: Auto Clarify recipient does not match bound thread email'
      );
    }

    const { user, gmail } = await getUserGmailClient(ownerId);
    const fromEmail = user.gmailAuth?.email || 'me';
    const baseSubject = project.channelLinks?.gmailSubject || project.title;
    const replySubject = /^re:/i.test(baseSubject) ? baseSubject : `Re: ${baseSubject}`;

    const threadMeta = await runWithReconnectGuard(user, () =>
      gmail.users.threads.get({
        userId: 'me',
        id: threadId,
        format: 'metadata',
        metadataHeaders: ['Message-ID', 'References'],
      })
    );
    const metaMsgs = threadMeta.data?.messages || [];
    const lastMsgHeaders = metaMsgs[metaMsgs.length - 1]?.payload?.headers || [];
    const lastMessageId = getHeader(lastMsgHeaders, 'Message-ID');
    const existingRefs = getHeader(lastMsgHeaders, 'References');
    const references = [existingRefs, lastMessageId].filter(Boolean).join(' ');

    const raw = await buildMimeEmailRaw({
      from: fromEmail,
      to: boundClientEmail,
      subject: replySubject,
      text: bodyText,
      inReplyTo: lastMessageId,
      references,
    });

    const sentRes = await runWithReconnectGuard(user, () =>
      gmail.users.messages.send({
        userId: 'me',
        requestBody: { raw, threadId },
      })
    );

    const now = new Date();
    const sentGmailId = sentRes?.data?.id ? String(sentRes.data.id) : null;

    await Project.updateOne(
      { _id: projectId },
      {
        $set: {
          stage: 'wait',
          lastDelivery: {
            id: deliveryId,
            channel: 'gmail',
            type: 'questions',
            recipient: boundClientEmail,
            status: 'sent',
            version: null,
            errorCode: null,
            errorMessage: null,
            sentAt: now,
          },
        },
      }
    );

    logInfo('gmail_autoclarify_sent', {
      projectId: project._id.toString(),
      connector: 'gmail',
      threadId,
      deliveryId,
      questionsSentCount: questionIndex,
    });

    return {
      sent: true,
      gmailMessageId: sentGmailId,
      recipient: boundClientEmail,
      sentAt: now,
    };
  } catch (err) {
    const mapped = classifyGmailSendError(err);
    await Project.updateOne(
      { _id: projectId },
      {
        $set: {
          lastDelivery: {
            id: deliveryId,
            channel: 'gmail',
            type: 'questions',
            recipient: boundClientEmail || null,
            status: 'failed',
            version: null,
            errorCode: mapped.code,
            errorMessage: mapped.message,
            sentAt: new Date(),
          },
        },
      }
    );

    logError('gmail_autoclarify_send_failed', {
      projectId: project._id.toString(),
      connector: 'gmail',
      deliveryId,
      errorCode: mapped.code,
      statusCode: mapped.statusCode,
    });

    throw new AppError(mapped.statusCode, mapped.code, mapped.message);
  } finally {
    await Project.updateOne(
      { _id: projectId },
      { $set: { sendingInProgress: false } }
    );
  }
}
