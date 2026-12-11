import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Telegraf } from 'telegraf';
import { getEnv } from '../configs/env.mjs';
import { BriefVersion } from '../models/BriefVersion.mjs';
import { Project } from '../models/Project.mjs';
import { AppError } from '../utils/AppError.mjs';
import { logError, logInfo } from '../utils/logger.mjs';
import { formatQuestionForClientText } from '../utils/questionFormatter.mjs';
import { recordApproval } from './briefService.mjs';
import { createMessage } from './messageService.mjs';
import { generateBriefPdfBuffer } from './pdfService.mjs';
import { formatProject } from './projectService.mjs';

const INVITE_TTL_MS = 30 * 60 * 1000;

let activeBot = null;
let customTransport = null;
let resolvedBotUsername = '';

export function setTelegramTransport(transport) {
  customTransport = transport;
}

export function resetTelegramTransport() {
  customTransport = null;
}

export function isTelegramConfigured() {
  const env = getEnv();
  return Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_BOT_TOKEN.trim());
}

function getTransport() {
  if (customTransport) return customTransport;
  if (activeBot) {
    return {
      sendMessage: (chatId, text, extra) =>
        activeBot.telegram.sendMessage(chatId, text, extra),
      sendDocument: (chatId, doc, extra) =>
        activeBot.telegram.sendDocument(chatId, doc, extra),
      answerCbQuery: (cbId, text) =>
        activeBot.telegram.answerCbQuery(cbId, text),
    };
  }
  const env = getEnv();
  if (env.TELEGRAM_BOT_TOKEN) {
    const tmpBot = new Telegraf(env.TELEGRAM_BOT_TOKEN);
    return {
      sendMessage: (chatId, text, extra) =>
        tmpBot.telegram.sendMessage(chatId, text, extra),
      sendDocument: (chatId, doc, extra) =>
        tmpBot.telegram.sendDocument(chatId, doc, extra),
      answerCbQuery: (cbId, text) =>
        tmpBot.telegram.answerCbQuery(cbId, text),
    };
  }
  return null;
}

async function safeSendMessage(chatId, text, extra) {
  const transport = getTransport();
  if (!transport) return;
  try {
    await transport.sendMessage(chatId, text, extra);
  } catch (err) {
    logError('telegram_reply_failed', {
      connector: 'telegram',
      errorCode: err?.code || 'TELEGRAM_SEND_FAILED',
    });
  }
}

async function safeAnswerCallback(cbId, text) {
  const transport = getTransport();
  if (!transport || !cbId) return;
  try {
    await transport.answerCbQuery(cbId, text);
  } catch {
    // non-fatal UI spinner dismissal
  }
}

export function getTelegramStatusInfo(project) {
  const env = getEnv();
  const links = project.channelLinks || {};
  return {
    configured: isTelegramConfigured(),
    botUsername: env.TELEGRAM_BOT_USERNAME || resolvedBotUsername || null,
    connected: Boolean(links.telegramChatId),
    chatId: links.telegramChatId || null,
    inviteExpiresAt: links.telegramInviteExpiresAt || null,
    lastDelivery:
      project.lastDelivery?.channel === 'telegram' ? project.lastDelivery : null,
  };
}

export async function createTelegramInvite(ownerId, projectId) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOne({ _id: projectId, owner: ownerId });
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  const env = getEnv();
  const inviteToken = crypto.randomBytes(24).toString('base64url');
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);

  project.channelLinks = {
    ...(project.channelLinks?.toObject?.() || project.channelLinks || {}),
    telegramInviteToken: inviteToken,
    telegramInviteExpiresAt: expiresAt,
    telegramInviteUsedAt: null,
  };
  await project.save();

  const username = (env.TELEGRAM_BOT_USERNAME || resolvedBotUsername || '').replace(
    /^@/,
    ''
  );
  const inviteUrl = username
    ? `https://t.me/${username}?start=${inviteToken}`
    : null;

  logInfo('telegram_invite_created', {
    projectId: project._id.toString(),
    connector: 'telegram',
  });

  return {
    configured: isTelegramConfigured(),
    inviteToken,
    inviteUrl,
    botCommand: `/start ${inviteToken}`,
    expiresAt,
  };
}

async function handleStartCommand({ chatId, token, updateId }) {
  if (!token) {
    await safeSendMessage(
      chatId,
      'Welcome to BriefReady. Please open the full invitation link shared by your project lead.'
    );
    return { handled: false, reason: 'missing_token' };
  }

  const candidate = await Project.findOne({
    'channelLinks.telegramInviteToken': token,
  }).lean();

  if (!candidate) {
    await safeSendMessage(
      chatId,
      'This invitation link is invalid. Please ask your project lead for a new link.'
    );
    return { handled: false, reason: 'invalid_token' };
  }

  if (candidate.channelLinks?.telegramInviteUsedAt) {
    await safeSendMessage(
      chatId,
      'This invitation link has already been used. Please ask your project lead for a new link.'
    );
    return { handled: false, reason: 'invite_already_used' };
  }

  if (
    !candidate.channelLinks?.telegramInviteExpiresAt ||
    new Date() > new Date(candidate.channelLinks.telegramInviteExpiresAt)
  ) {
    await safeSendMessage(
      chatId,
      'This invitation link has expired. Please ask your project lead for a new link.'
    );
    return { handled: false, reason: 'invite_expired' };
  }

  // Atomic single-use claim
  const claimed = await Project.findOneAndUpdate(
    {
      _id: candidate._id,
      'channelLinks.telegramInviteToken': token,
      'channelLinks.telegramInviteUsedAt': null,
      'channelLinks.telegramInviteExpiresAt': { $gt: new Date() },
    },
    {
      $set: {
        'channelLinks.telegramChatId': String(chatId),
        'channelLinks.telegramInviteUsedAt': new Date(),
      },
      $addToSet: {
        'channelLinks.telegramProcessedUpdateIds': updateId,
      },
    },
    { new: true }
  );

  if (!claimed) {
    await safeSendMessage(
      chatId,
      'This invitation link could not be claimed. Please request a fresh link.'
    );
    return { handled: false, reason: 'invite_race_lost' };
  }

  logInfo('telegram_chat_bound', {
    projectId: claimed._id.toString(),
    connector: 'telegram',
    updateId,
  });

  await safeSendMessage(
    chatId,
    `Connected to "${claimed.title}". Consent notice: messages and button responses you send here are saved to the project workspace and may be analysed to clarify requirements and prepare your project brief.`
  );

  return {
    handled: true,
    action: 'bound',
    projectId: claimed._id.toString(),
  };
}

async function handleCallbackQuery(callbackQuery, updateId) {
  const cbId = callbackQuery.id;
  const chatId = String(callbackQuery.message?.chat?.id ?? '');
  const data = String(callbackQuery.data || '');

  if (!chatId) {
    await safeAnswerCallback(cbId, 'Unsupported chat.');
    return { handled: false, reason: 'missing_chat' };
  }

  const project = await Project.findOneAndUpdate(
    {
      'channelLinks.telegramChatId': chatId,
      'channelLinks.telegramProcessedUpdateIds': { $ne: updateId },
    },
    {
      $push: {
        'channelLinks.telegramProcessedUpdateIds': {
          $each: [updateId],
          $slice: -200,
        },
      },
    },
    { new: true }
  );

  if (!project) {
    const bound = await Project.findOne({
      'channelLinks.telegramChatId': chatId,
    }).lean();
    if (bound) {
      await safeAnswerCallback(cbId, 'Already processed.');
      return { handled: false, reason: 'duplicate_update' };
    }
    await safeAnswerCallback(cbId, 'This chat is not linked to a project.');
    await safeSendMessage(
      chatId,
      'This chat is not linked to a BriefReady project.'
    );
    return { handled: false, reason: 'unbound_chat' };
  }

  const match = data.match(/^(brief_approve|brief_changes):([^:]+):(\d+)$/);
  if (!match) {
    await safeAnswerCallback(cbId, 'Unknown action.');
    return { handled: false, reason: 'unknown_callback' };
  }

  const [, action, targetProjectId, versionStr] = match;
  if (targetProjectId !== project._id.toString()) {
    await safeAnswerCallback(cbId, 'This button belongs to another project.');
    return { handled: false, reason: 'project_mismatch' };
  }

  const version = Number(versionStr);
  const from = callbackQuery.from || {};
  const clientIdentifier = from.username
    ? `@${from.username}`
    : [from.first_name, from.last_name].filter(Boolean).join(' ') || chatId;

  const status = action === 'brief_approve' ? 'approved' : 'changes_requested';

  try {
    await recordApproval(project.owner.toString(), project._id.toString(), {
      version,
      clientIdentifier,
      method: 'telegram',
      status,
      confirmationText:
        status === 'approved'
          ? 'Approved via Telegram button'
          : 'Changes requested via Telegram button',
    });

    await safeAnswerCallback(
      cbId,
      status === 'approved'
        ? `Brief v${version} approved`
        : `Changes requested on v${version}`
    );

    await safeSendMessage(
      chatId,
      status === 'approved'
        ? `Thank you — Brief v${version} for "${project.title}" is now marked as Approved.`
        : `Got it — change request recorded for Brief v${version}. Please reply here with the updates you would like.`
    );

    logInfo('telegram_callback_processed', {
      projectId: project._id.toString(),
      connector: 'telegram',
      version,
      updateId,
    });

    return { handled: true, action: status, version };
  } catch (err) {
    if (err?.code === 'STALE_VERSION') {
      await safeAnswerCallback(
        cbId,
        `Version v${version} is outdated. Please use the latest PDF.`
      );
      await safeSendMessage(
        chatId,
        `Brief v${version} is no longer the latest version, so it cannot be approved. Please review the latest brief sent by your project lead.`
      );
      return { handled: false, reason: 'stale_version' };
    }
    throw err;
  }
}

/**
 * Process a single incoming Telegram update (invite / text / callback button).
 */
export async function processTelegramUpdate(update) {
  if (!update || typeof update.update_id !== 'number') {
    return { handled: false, reason: 'invalid_update' };
  }

  const updateId = update.update_id;

  if (update.callback_query) {
    return handleCallbackQuery(update.callback_query, updateId);
  }

  const msg = update.message;
  if (!msg || !msg.chat || typeof msg.text !== 'string') {
    return { handled: false, reason: 'ignored_update_type' };
  }

  const chatId = String(msg.chat.id);
  const trimmed = msg.text.trim();

  if (trimmed.startsWith('/start')) {
    const existingAlreadyProcessed = await Project.findOne({
      'channelLinks.telegramProcessedUpdateIds': updateId,
    }).lean();
    if (existingAlreadyProcessed) {
      return { handled: false, reason: 'duplicate_update' };
    }
    const token = trimmed.split(/\s+/)[1] || '';
    return handleStartCommand({ chatId, token, updateId });
  }

  // Bound chat check + atomic update_id deduplication
  const project = await Project.findOneAndUpdate(
    {
      'channelLinks.telegramChatId': chatId,
      'channelLinks.telegramProcessedUpdateIds': { $ne: updateId },
    },
    {
      $push: {
        'channelLinks.telegramProcessedUpdateIds': {
          $each: [updateId],
          $slice: -200,
        },
      },
    },
    { new: true }
  );

  if (!project) {
    const existingBound = await Project.findOne({
      'channelLinks.telegramChatId': chatId,
    }).lean();
    if (existingBound) {
      return { handled: false, reason: 'duplicate_update' };
    }

    await safeSendMessage(
      chatId,
      'This chat is not linked to a BriefReady project. Please open an invitation link from your project lead first.'
    );
    return { handled: false, reason: 'unbound_chat' };
  }

  const sentAt = msg.date
    ? new Date(msg.date * 1000).toISOString()
    : new Date().toISOString();

  const result = await createMessage(
    project.owner.toString(),
    project._id.toString(),
    {
      sender: 'client',
      channel: 'telegram',
      text: msg.text,
      externalId: `tg-msg-${msg.message_id}`,
      sentAt,
    }
  );

  logInfo('telegram_message_ingested', {
    projectId: project._id.toString(),
    connector: 'telegram',
    updateId,
    messageId: result.message?.id,
  });

  return {
    handled: true,
    action: 'message',
    projectId: project._id.toString(),
    result,
  };
}

function classifyTelegramSendError(err) {
  const status = err?.response?.error_code || err?.code || err?.status;
  const raw = String(err?.description || err?.message || '').toLowerCase();
  if (
    status === 403 ||
    raw.includes('blocked') ||
    raw.includes('chat not found') ||
    raw.includes('kicked') ||
    raw.includes('deactivated')
  ) {
    return {
      statusCode: 502,
      code: 'TELEGRAM_BOT_BLOCKED',
      message: 'Telegram bot was blocked by the client or the chat is unavailable.',
    };
  }
  if (status === 401) {
    return {
      statusCode: 502,
      code: 'TELEGRAM_AUTH_FAILED',
      message: 'Missing Telegram bot permission — verify TELEGRAM_BOT_TOKEN.',
    };
  }
  return {
    statusCode: 502,
    code: 'TELEGRAM_SEND_FAILED',
    message: 'Failed to deliver via Telegram — check network and retry.',
  };
}

export async function sendViaTelegram(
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
    const transport = getTransport();
    if (!transport) {
      throw new AppError(
        503,
        'CONNECTOR_NOT_CONFIGURED',
        'Telegram bot is not configured'
      );
    }

    const boundChatId = project.channelLinks?.telegramChatId;
    if (!boundChatId) {
      throw new AppError(
        400,
        'CONNECTOR_NOT_LINKED',
        'No Telegram chat is linked to this project yet'
      );
    }

    if (confirmRecipient.trim() !== boundChatId) {
      throw new AppError(
        400,
        'UNAUTHORIZED_RECIPIENT',
        'Recipient confirmation does not match the bound Telegram chat ID'
      );
    }

    const deliveryId = crypto.randomBytes(8).toString('hex');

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

      const unsentApproved = approvedQuestions.filter((q) => q.status !== 'sent');
      if (unsentApproved.length === 0) {
        throw new AppError(
          400,
          'NO_UNSENT_APPROVED_QUESTIONS',
          'All approved questions have already been sent.'
        );
      }

      const unsentIds = new Set(unsentApproved.map((q) => q.id));
      const lines = [
        `Questions for ${project.title}:`,
        '',
        ...unsentApproved.map((q, idx) => formatQuestionForClientText(q, { index: idx + 1 })),
        '',
        'Please reply directly in this chat so we can update your project brief.',
      ];

      try {
        await transport.sendMessage(boundChatId, lines.join('\n'));
        const now = new Date();
        project.pendingQuestions = project.pendingQuestions.map((q) => {
          const plain = typeof q.toObject === 'function' ? q.toObject() : { ...q };
          if (unsentIds.has(plain.id)) {
            return {
              ...plain,
              status: 'sent',
              sentAt: now,
              sentChannel: 'telegram',
              sentRecipient: boundChatId,
            };
          }
          return plain;
        });
        project.stage = 'wait';
        project.lastDelivery = {
          id: deliveryId,
          channel: 'telegram',
          type: 'questions',
          recipient: boundChatId,
          status: 'sent',
          version: null,
          errorCode: null,
          errorMessage: null,
          sentAt: now,
        };
        await project.save();

        logInfo('telegram_questions_sent', {
          projectId: project._id.toString(),
          connector: 'telegram',
          deliveryId,
          count: unsentApproved.length,
        });

        return {
          sent: true,
          delivery: project.lastDelivery,
          project: formatProject(project),
        };
      } catch (err) {
        const mapped = classifyTelegramSendError(err);
        project.lastDelivery = {
          id: deliveryId,
          channel: 'telegram',
          type: 'questions',
          recipient: boundChatId,
          status: 'failed',
          version: null,
          errorCode: mapped.code,
          errorMessage: mapped.message,
          sentAt: new Date(),
        };
        await project.save();

        logError('telegram_send_failed', {
          projectId: project._id.toString(),
          connector: 'telegram',
          deliveryId,
          errorCode: mapped.code,
          statusCode: mapped.statusCode,
        });

        throw new AppError(mapped.statusCode, mapped.code, mapped.message);
      }
    }

    // Brief PDF + Approve / Request changes buttons
    const targetBrief = version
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

    const pdfBuffer = await generateBriefPdfBuffer(
      ownerId,
      projectId,
      targetBrief.version,
      { part: 'client' }
    );

    try {
      await transport.sendDocument(
        boundChatId,
        {
          source: pdfBuffer,
          filename: `brief-${projectId}-v${targetBrief.version}.pdf`,
        },
        {
          caption: `${project.title} — Brief v${targetBrief.version}. Please review and use a button below to approve or request changes.`,
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: 'Approve brief',
                  callback_data: `brief_approve:${projectId}:${targetBrief.version}`,
                },
                {
                  text: 'Request changes',
                  callback_data: `brief_changes:${projectId}:${targetBrief.version}`,
                },
              ],
            ],
          },
        }
      );

      project.lastDelivery = {
        id: deliveryId,
        channel: 'telegram',
        type: 'brief_pdf',
        recipient: boundChatId,
        status: 'sent',
        version: targetBrief.version,
        errorCode: null,
        errorMessage: null,
        sentAt: new Date(),
      };
      await project.save();

      logInfo('telegram_pdf_sent', {
        projectId: project._id.toString(),
        connector: 'telegram',
        version: targetBrief.version,
        deliveryId,
      });

      return {
        sent: true,
        delivery: project.lastDelivery,
        project: formatProject(project),
      };
    } catch (err) {
      const mapped = classifyTelegramSendError(err);
      project.lastDelivery = {
        id: deliveryId,
        channel: 'telegram',
        type: 'brief_pdf',
        recipient: boundChatId,
        status: 'failed',
        version: targetBrief.version,
        errorCode: mapped.code,
        errorMessage: mapped.message,
        sentAt: new Date(),
      };
      await project.save();

      logError('telegram_send_failed', {
        projectId: project._id.toString(),
        connector: 'telegram',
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

export async function disconnectTelegram(ownerId, projectId) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOneAndUpdate(
    { _id: projectId, owner: ownerId },
    {
      $set: {
        'channelLinks.telegramChatId': null,
        'channelLinks.telegramInviteToken': null,
        'channelLinks.telegramInviteExpiresAt': null,
        'channelLinks.telegramInviteUsedAt': null,
      },
    },
    { new: true }
  ).lean();

  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  return formatProject(project);
}

/**
 * Start Telegraf long polling without blocking server startup.
 * Never invoked by app.mjs or automated tests.
 */
export function startTelegramPolling() {
  const env = getEnv();
  if (!env.TELEGRAM_BOT_TOKEN) {
    logInfo('telegram_not_configured', { connector: 'telegram' });
    return { started: false, stop: () => {} };
  }

  const bot = new Telegraf(env.TELEGRAM_BOT_TOKEN);
  activeBot = bot;

  bot.use(async (ctx) => {
    try {
      await processTelegramUpdate(ctx.update);
    } catch (err) {
      logError('telegram_update_error', {
        connector: 'telegram',
        updateId: ctx.update?.update_id,
        errorCode: err?.code || 'INTERNAL_ERROR',
      });
    }
  });

  bot.catch((err) => {
    logError('telegram_bot_error', {
      connector: 'telegram',
      errorCode: err?.code || 'TELEGRAM_ERROR',
    });
  });

  // Launch non-blocking
  bot.telegram
    .getMe()
    .then((me) => {
      if (me?.username) resolvedBotUsername = me.username;
    })
    .catch(() => {});

  bot.launch().catch((err) => {
    logError('telegram_launch_failed', {
      connector: 'telegram',
      errorCode: err?.code || 'TELEGRAM_LAUNCH_FAILED',
    });
  });

  logInfo('telegram_polling_started', { connector: 'telegram' });

  return {
    started: true,
    stop: (signal = 'SIGTERM') => {
      try {
        bot.stop(signal);
      } catch {
        // ignore if already stopped
      }
      activeBot = null;
    },
  };
}
