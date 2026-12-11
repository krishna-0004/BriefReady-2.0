import { createMessage, listMessages } from '../services/messageService.mjs';

export async function list(req, res, next) {
  try {
    const messages = await listMessages(req.user.id, req.params.id);
    res.status(200).json({ messages });
  } catch (err) {
    next(err);
  }
}

export async function create(req, res, next) {
  try {
    const result = await createMessage(req.user.id, req.params.id, req.body);
    const status = result.duplicate ? 200 : 201;
    res.status(status).json(result);
  } catch (err) {
    next(err);
  }
}
