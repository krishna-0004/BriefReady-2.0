import {
  createProject,
  deleteProjectById,
  getProjectById,
  listProjects,
  recordProjectConsent,
  updateProjectById,
} from '../services/projectService.mjs';

export async function list(req, res, next) {
  try {
    const projects = await listProjects(req.user.id);
    res.status(200).json({ projects });
  } catch (err) {
    next(err);
  }
}

export async function create(req, res, next) {
  try {
    const project = await createProject(req.user.id, req.body);
    res.status(201).json({ project });
  } catch (err) {
    next(err);
  }
}

export async function getOne(req, res, next) {
  try {
    const project = await getProjectById(req.user.id, req.params.id);
    res.status(200).json({ project });
  } catch (err) {
    next(err);
  }
}

export async function update(req, res, next) {
  try {
    const project = await updateProjectById(req.user.id, req.params.id, req.body);
    res.status(200).json({ project });
  } catch (err) {
    next(err);
  }
}

export async function consent(req, res, next) {
  try {
    const project = await recordProjectConsent(
      req.user.id,
      req.params.id,
      req.body.granted
    );
    res.status(200).json({ project });
  } catch (err) {
    next(err);
  }
}

export async function remove(req, res, next) {
  try {
    const result = await deleteProjectById(req.user.id, req.params.id);
    res.status(200).json({ deleted: true, id: result.id });
  } catch (err) {
    next(err);
  }
}
