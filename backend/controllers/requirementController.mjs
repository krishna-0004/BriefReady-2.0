import {
  addRequirement,
  listRequirements,
  removeRequirement,
  updateRequirement,
} from '../services/requirementService.mjs';

export async function list(req, res, next) {
  try {
    const data = await listRequirements(req.user.id, req.params.id);
    res.status(200).json(data);
  } catch (err) {
    next(err);
  }
}

export async function create(req, res, next) {
  try {
    const result = await addRequirement(req.user.id, req.params.id, req.body);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

export async function update(req, res, next) {
  try {
    const result = await updateRequirement(
      req.user.id,
      req.params.id,
      req.params.reqId,
      req.body
    );
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function remove(req, res, next) {
  try {
    const result = await removeRequirement(req.user.id, req.params.id, req.params.reqId);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
