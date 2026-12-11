import {
  checkAutoClarifyNow,
  enableAutoClarify,
  stopAutoClarify,
} from '../services/autoClarifyService.mjs';

export async function gmailAutoClarifyEnable(req, res, next) {
  try {
    const result = await enableAutoClarify(req.user.id, req.params.id, req.body);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function gmailAutoClarifyCheck(req, res, next) {
  try {
    const result = await checkAutoClarifyNow(req.user.id, req.params.id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function gmailAutoClarifyStop(req, res, next) {
  try {
    const result = await stopAutoClarify(req.user.id, req.params.id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
