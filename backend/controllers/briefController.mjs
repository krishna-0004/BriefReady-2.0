import {
  getLatestBrief,
  listBriefVersions,
  recordApproval,
  updateBrief,
} from '../services/briefService.mjs';
import {
  generateDeveloperPack,
  getDeveloperPack,
} from '../services/developerPackService.mjs';
import { generateBriefPdfBuffer } from '../services/pdfService.mjs';
import { AppError } from '../utils/AppError.mjs';

export async function getBrief(req, res, next) {
  try {
    const data = await getLatestBrief(req.user.id, req.params.id);
    res.status(200).json(data);
  } catch (err) {
    next(err);
  }
}

export async function patchBrief(req, res, next) {
  try {
    const brief = await updateBrief(req.user.id, req.params.id, req.body);
    res.status(200).json({ brief });
  } catch (err) {
    next(err);
  }
}

export async function listVersions(req, res, next) {
  try {
    const versions = await listBriefVersions(req.user.id, req.params.id);
    res.status(200).json({ versions });
  } catch (err) {
    next(err);
  }
}

export async function downloadPdf(req, res, next) {
  try {
    const rawPart = String(req.query.part || 'client').toLowerCase();
    if (!['client', 'full', 'developer'].includes(rawPart)) {
      throw new AppError(400, 'INVALID_PART', 'part query parameter must be client or full');
    }
    const part = rawPart === 'developer' ? 'full' : rawPart;
    const pdfBuffer = await generateBriefPdfBuffer(
      req.user.id,
      req.params.id,
      req.query.version,
      { part }
    );
    const versionSuffix = req.query.version ? `-v${req.query.version}` : '';
    const prefix = part === 'full' ? 'developer-pack' : 'client-brief';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${prefix}-${req.params.id}${versionSuffix}.pdf"`
    );
    res.status(200).send(pdfBuffer);
  } catch (err) {
    next(err);
  }
}

export async function getDevPack(req, res, next) {
  try {
    const data = await getDeveloperPack(
      req.user.id,
      req.params.id,
      req.query.version
    );
    res.status(200).json(data);
  } catch (err) {
    next(err);
  }
}

export async function generateDevPack(req, res, next) {
  try {
    const data = await generateDeveloperPack(req.user.id, req.params.id, req.body);
    res.status(200).json(data);
  } catch (err) {
    next(err);
  }
}

export async function approve(req, res, next) {
  try {
    const result = await recordApproval(req.user.id, req.params.id, req.body);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
