import {
  getLatestBrief,
  listBriefVersions,
  recordApproval,
  updateBrief,
} from '../services/briefService.mjs';
import { generateBriefPdfBuffer } from '../services/pdfService.mjs';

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
    const pdfBuffer = await generateBriefPdfBuffer(
      req.user.id,
      req.params.id,
      req.query.version
    );
    const versionSuffix = req.query.version ? `-v${req.query.version}` : '';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="brief-${req.params.id}${versionSuffix}.pdf"`
    );
    res.status(200).send(pdfBuffer);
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
