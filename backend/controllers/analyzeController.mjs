import { runProjectAnalysis } from '../services/analyzeService.mjs';

export async function analyze(req, res, next) {
  try {
    const result = await runProjectAnalysis(req.user.id, req.params.id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
