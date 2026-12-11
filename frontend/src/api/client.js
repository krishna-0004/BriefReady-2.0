import axios from 'axios';

const baseURL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

export const apiClient = axios.create({
  baseURL,
  withCredentials: true,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
  },
});

export function normalizeApiError(error) {
  if (error?.response?.data?.error) {
    return {
      status: error.response.status,
      code: error.response.data.error.code || 'API_ERROR',
      message: error.response.data.error.message || 'Request failed',
    };
  }
  if (error?.code === 'ECONNABORTED') {
    return {
      status: 0,
      code: 'TIMEOUT',
      message: 'The request timed out. Please try again.',
    };
  }
  return {
    status: error?.response?.status || 0,
    code: 'NETWORK_ERROR',
    message: 'Unable to reach the server. Check that the backend is running.',
  };
}

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const normalized = normalizeApiError(error);
    const reqUrl = String(error?.config?.url || '');
    const isAuthAttempt =
      reqUrl.includes('/auth/login') ||
      reqUrl.includes('/auth/register') ||
      reqUrl.includes('/auth/me');
    if (normalized.status === 401 && !isAuthAttempt && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('briefready:unauthorized'));
    }
    const wrapped = new Error(normalized.message);
    wrapped.code = normalized.code;
    wrapped.status = normalized.status;
    return Promise.reject(wrapped);
  }
);

export const authApi = {
  async register(payload) {
    const { data } = await apiClient.post('/auth/register', payload);
    return data.user;
  },
  async login(payload) {
    const { data } = await apiClient.post('/auth/login', payload);
    return data.user;
  },
  async logout() {
    const { data } = await apiClient.post('/auth/logout');
    return data;
  },
  async me() {
    const { data } = await apiClient.get('/auth/me');
    return data.user;
  },
};

export const projectsApi = {
  async list() {
    const { data } = await apiClient.get('/projects');
    return data.projects;
  },
  async create(payload) {
    const { data } = await apiClient.post('/projects', payload);
    return data.project;
  },
  async get(id) {
    const { data } = await apiClient.get(`/projects/${id}`);
    return data.project;
  },
  async update(id, payload) {
    const { data } = await apiClient.patch(`/projects/${id}`, payload);
    return data.project;
  },
  async consent(id, granted) {
    const { data } = await apiClient.post(`/projects/${id}/consent`, { granted });
    return data.project;
  },
  async remove(id) {
    const { data } = await apiClient.delete(`/projects/${id}`);
    return data;
  },
  async listMessages(id) {
    const { data } = await apiClient.get(`/projects/${id}/messages`);
    return data.messages;
  },
  async createMessage(id, payload) {
    const { data } = await apiClient.post(`/projects/${id}/messages`, payload, {
      timeout: 30000,
    });
    return data;
  },
  async analyze(id) {
    const { data } = await apiClient.post(
      `/projects/${id}/analyze`,
      {},
      { timeout: 30000 }
    );
    return data;
  },
  async listRequirements(id) {
    const { data } = await apiClient.get(`/projects/${id}/requirements`);
    return data.requirements;
  },
  async addRequirement(id, payload) {
    const { data } = await apiClient.post(`/projects/${id}/requirements`, payload);
    return data;
  },
  async updateRequirement(id, reqId, payload) {
    const { data } = await apiClient.patch(
      `/projects/${id}/requirements/${reqId}`,
      payload
    );
    return data;
  },
  async removeRequirement(id, reqId) {
    const { data } = await apiClient.delete(`/projects/${id}/requirements/${reqId}`);
    return data;
  },
  async listQuestions(id) {
    const { data } = await apiClient.get(`/projects/${id}/questions`);
    return data.questions;
  },
  async updateQuestions(id, payload) {
    const { data } = await apiClient.patch(`/projects/${id}/questions`, payload);
    return data;
  },
  async getBrief(id) {
    const { data } = await apiClient.get(`/projects/${id}/brief`);
    return data;
  },
  async updateBrief(id, payload) {
    const { data } = await apiClient.patch(`/projects/${id}/brief`, payload);
    return data.brief;
  },
  async listBriefVersions(id) {
    const { data } = await apiClient.get(`/projects/${id}/brief/versions`);
    return data.versions;
  },
  async approveBrief(id, payload) {
    const { data } = await apiClient.post(`/projects/${id}/approve`, payload);
    return data;
  },
  async downloadBriefPdf(id, version, part = 'client') {
    const params = {};
    if (version) params.version = version;
    if (part) params.part = part;
    const response = await apiClient.get(`/projects/${id}/brief/pdf`, {
      params,
      responseType: 'blob',
      timeout: 25000,
    });
    return response.data;
  },

  async getDeveloperPack(id, version) {
    const params = version ? { version } : undefined;
    const { data } = await apiClient.get(`/projects/${id}/brief/developer-pack`, {
      params,
    });
    return data;
  },

  async generateDeveloperPack(id, payload = {}) {
    const { data } = await apiClient.post(
      `/projects/${id}/brief/developer-pack/generate`,
      payload,
      { timeout: 90000 }
    );
    return data;
  },
};

export const connectorsApi = {
  async telegramStatus(projectId) {
    const { data } = await apiClient.get(
      `/projects/${projectId}/connectors/telegram/status`
    );
    return data.telegram;
  },
  async telegramInvite(projectId) {
    const { data } = await apiClient.post(
      `/projects/${projectId}/connectors/telegram/invite`
    );
    return data;
  },
  async telegramSend(projectId, payload) {
    const { data } = await apiClient.post(
      `/projects/${projectId}/connectors/telegram/send`,
      payload,
      { timeout: 25000 }
    );
    return data;
  },
  async telegramDisconnect(projectId) {
    const { data } = await apiClient.post(
      `/projects/${projectId}/connectors/telegram/disconnect`
    );
    return data.project;
  },
  async gmailStatus(projectId) {
    const { data } = await apiClient.get(
      `/projects/${projectId}/connectors/gmail/status`
    );
    return data.gmail;
  },
  async gmailAuthUrl(projectId) {
    const { data } = await apiClient.get('/connectors/gmail/auth-url', {
      params: { projectId },
    });
    return data;
  },
  async gmailListThreads(projectId) {
    const { data } = await apiClient.get(
      `/projects/${projectId}/connectors/gmail/threads`
    );
    return data.threads;
  },
  async gmailSelectThread(projectId, threadId) {
    const { data } = await apiClient.post(
      `/projects/${projectId}/connectors/gmail/select-thread`,
      { threadId }
    );
    return data.project;
  },
  async gmailUnlinkThread(projectId) {
    const { data } = await apiClient.post(
      `/projects/${projectId}/connectors/gmail/unlink`
    );
    return data.project;
  },
  async gmailSync(projectId) {
    const { data } = await apiClient.post(
      `/projects/${projectId}/connectors/gmail/sync`,
      {},
      { timeout: 30000 }
    );
    return data;
  },
  async gmailSend(projectId, payload) {
    const { data } = await apiClient.post(
      `/projects/${projectId}/connectors/gmail/send`,
      payload,
      { timeout: 25000 }
    );
    return data;
  },
  async gmailAutoClarifyEnable(projectId, payload) {
    const { data } = await apiClient.post(
      `/projects/${projectId}/connectors/gmail/auto-clarify/enable`,
      payload,
      { timeout: 45000 }
    );
    return data;
  },
  async gmailAutoClarifyCheck(projectId) {
    const { data } = await apiClient.post(
      `/projects/${projectId}/connectors/gmail/auto-clarify/check`,
      {},
      { timeout: 45000 }
    );
    return data;
  },
  async gmailAutoClarifyStop(projectId) {
    const { data } = await apiClient.post(
      `/projects/${projectId}/connectors/gmail/auto-clarify/stop`
    );
    return data;
  },
  async gmailDisconnect() {
    const { data } = await apiClient.post('/connectors/gmail/disconnect');
    return data;
  },
};
