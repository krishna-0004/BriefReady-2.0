import { Router } from 'express';
import {
  consent,
  create,
  getOne,
  list,
  remove,
  update,
} from '../controllers/projectController.mjs';
import * as messageController from '../controllers/messageController.mjs';
import { analyze } from '../controllers/analyzeController.mjs';
import * as requirementController from '../controllers/requirementController.mjs';
import * as questionController from '../controllers/questionController.mjs';
import * as briefController from '../controllers/briefController.mjs';
import * as connectorController from '../controllers/connectorController.mjs';
import * as autoClarifyController from '../controllers/autoClarifyController.mjs';
import { requireAuth } from '../middlewares/auth.mjs';
import { validateBody } from '../middlewares/validate.mjs';
import {
  enableAutoClarifySchema,
  selectGmailThreadSchema,
  sendConnectorSchema,
} from '../validators/connectorValidator.mjs';
import {
  approveBriefSchema,
  consentSchema,
  createMessageSchema,
  createProjectSchema,
  createRequirementSchema,
  generateDeveloperPackSchema,
  updateBriefSchema,
  updateProjectSchema,
  updateQuestionsSchema,
  updateRequirementSchema,
} from '../validators/projectValidator.mjs';

export function createProjectRouter() {
  const router = Router();

  router.use(requireAuth);

  // Projects
  router.get('/', list);
  router.post('/', validateBody(createProjectSchema), create);
  router.get('/:id', getOne);
  router.patch('/:id', validateBody(updateProjectSchema), update);
  router.post('/:id/consent', validateBody(consentSchema), consent);
  router.delete('/:id', remove);

  // Messages & analysis
  router.get('/:id/messages', messageController.list);
  router.post(
    '/:id/messages',
    validateBody(createMessageSchema),
    messageController.create
  );
  router.post('/:id/analyze', analyze);

  // Requirements
  router.get('/:id/requirements', requirementController.list);
  router.post(
    '/:id/requirements',
    validateBody(createRequirementSchema),
    requirementController.create
  );
  router.patch(
    '/:id/requirements/:reqId',
    validateBody(updateRequirementSchema),
    requirementController.update
  );
  router.delete('/:id/requirements/:reqId', requirementController.remove);

  // Questions
  router.get('/:id/questions', questionController.list);
  router.patch(
    '/:id/questions',
    validateBody(updateQuestionsSchema),
    questionController.update
  );

  // Brief, versions, Developer Pack, PDF & approval
  router.get('/:id/brief', briefController.getBrief);
  router.patch('/:id/brief', validateBody(updateBriefSchema), briefController.patchBrief);
  router.get('/:id/brief/versions', briefController.listVersions);
  router.get('/:id/brief/developer-pack', briefController.getDevPack);
  router.post(
    '/:id/brief/developer-pack/generate',
    validateBody(generateDeveloperPackSchema),
    briefController.generateDevPack
  );
  router.get('/:id/brief/pdf', briefController.downloadPdf);
  router.post('/:id/approve', validateBody(approveBriefSchema), briefController.approve);

  // Telegram connector
  router.get('/:id/connectors/telegram/status', connectorController.telegramStatus);
  router.post('/:id/connectors/telegram/invite', connectorController.telegramInvite);
  router.post(
    '/:id/connectors/telegram/send',
    validateBody(sendConnectorSchema),
    connectorController.telegramSend
  );
  router.post(
    '/:id/connectors/telegram/disconnect',
    connectorController.telegramDisconnect
  );

  // Gmail connector (project thread operations)
  router.get('/:id/connectors/gmail/status', connectorController.gmailStatus);
  router.get('/:id/connectors/gmail/threads', connectorController.gmailListThreads);
  router.post(
    '/:id/connectors/gmail/select-thread',
    validateBody(selectGmailThreadSchema),
    connectorController.gmailSelectThread
  );
  router.post('/:id/connectors/gmail/unlink', connectorController.gmailUnlinkThread);
  router.post('/:id/connectors/gmail/sync', connectorController.gmailSync);
  router.post(
    '/:id/connectors/gmail/send',
    validateBody(sendConnectorSchema),
    connectorController.gmailSend
  );
  router.post(
    '/:id/connectors/gmail/auto-clarify/enable',
    validateBody(enableAutoClarifySchema),
    autoClarifyController.gmailAutoClarifyEnable
  );
  router.post(
    '/:id/connectors/gmail/auto-clarify/check',
    autoClarifyController.gmailAutoClarifyCheck
  );
  router.post(
    '/:id/connectors/gmail/auto-clarify/stop',
    autoClarifyController.gmailAutoClarifyStop
  );

  return router;
}
