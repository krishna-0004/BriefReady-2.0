import { listQuestions, updateQuestions } from '../services/questionService.mjs';

export async function list(req, res, next) {
  try {
    const questions = await listQuestions(req.user.id, req.params.id);
    res.status(200).json({ questions });
  } catch (err) {
    next(err);
  }
}

export async function update(req, res, next) {
  try {
    const result = await updateQuestions(req.user.id, req.params.id, req.body);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
