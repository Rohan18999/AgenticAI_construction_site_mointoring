import axios from 'axios';

const baseURL = import.meta.env.VITE_API_URL || '/api';

export const api = axios.create({
  baseURL,
  timeout: 70_000,
});

function unwrap(response) {
  return response.data;
}

export function errorMessage(error) {
  if (error?.response?.data?.error) return error.response.data.error;
  if (error?.response?.data?.detail) return error.response.data.detail;
  if (error?.code === 'ERR_NETWORK') {
    return 'Cannot reach the backend. Is the Node server running on port 4100?';
  }
  return error?.message || 'Something went wrong';
}

/* ---------------------------------------------------------------- health */
export const getHealth = () =>
  api
    .get('/health', { validateStatus: (status) => status === 200 || status === 503 })
    .then(unwrap);

/* ----------------------------------------------------------------- sites */
export const getSites = () => api.get('/sites').then(unwrap);
export const getSite = (id) => api.get(`/sites/${id}`).then(unwrap);
export const createSite = (payload) => api.post('/sites', payload).then(unwrap);
export const updateSite = (id, payload) => api.put(`/sites/${id}`, payload).then(unwrap);
export const deleteSite = (id) => api.delete(`/sites/${id}`).then(unwrap);

/* ------------------------------------------------------------- monitoring */
function uploadRequest(endpoint, field, siteId, file, onProgress, options = {}) {
  const form = new FormData();
  form.append('siteId', siteId);
  form.append('annotate', 'true');
  if (options.zone) form.append('zone', options.zone);
  if (options.camera) form.append('camera', options.camera);
  form.append(field, file);
  return api
    .post(endpoint, form, {
      onUploadProgress: (event) => {
        if (!onProgress || !event.total) return;
        onProgress(Math.round((event.loaded / event.total) * 100));
      },
    })
    .then(unwrap);
}

export function uploadAndAnalyze(siteId, file, onProgress, options = {}) {
  return uploadRequest('/monitoring/upload', 'image', siteId, file, onProgress, options);
}

export function uploadVideo(siteId, file, onProgress, options = {}) {
  return uploadRequest('/monitoring/upload-video', 'video', siteId, file, onProgress, options);
}

/** Push one CCTV/NVR still frame through the same analysis pipeline. */
export function uploadSnapshot(siteId, file, camera, onProgress, options = {}) {
  return uploadRequest('/monitoring/snapshot', 'image', siteId, file, onProgress, {
    ...options,
    camera,
  });
}

/** Route an image or a video to the correct multipart endpoint. */
export function uploadMedia(siteId, file, onProgress, options = {}) {
  const isVideo = String(file?.type || '').startsWith('video/');
  return isVideo
    ? uploadVideo(siteId, file, onProgress, options)
    : uploadAndAnalyze(siteId, file, onProgress, options);
}

export const getImages = (params = {}) =>
  api.get('/monitoring/images', { params }).then(unwrap);
export const getImage = (id) => api.get(`/monitoring/images/${id}`).then(unwrap);

/** Turn a stored relative path (original/uuid.jpg) into a served URL. */
export function fileUrl(relativePath) {
  if (!relativePath) return '';
  if (/^https?:/i.test(relativePath)) return relativePath;
  return `${baseURL.replace(/\/+$/, '')}/monitoring/files/${relativePath}`;
}

/* ---------------------------------------------------------------- hazards */
export const getHazards = (params = {}) => api.get('/hazards', { params }).then(unwrap);
export const getHazardsForSite = (siteId) =>
  api.get(`/hazards/site/${siteId}`).then(unwrap);
export const getHazard = (id) => api.get(`/hazards/${id}`).then(unwrap);
export const updateHazardStatus = (id, status, reviewedBy = 'Supervisor') =>
  api.patch(`/hazards/${id}/status`, { status, reviewedBy }).then(unwrap);

/* -------------------------------------------------------------- dashboard */
export const getOverview = () => api.get('/dashboard/overview').then(unwrap);
export const getRiskDistribution = () =>
  api.get('/dashboard/risk-distribution').then(unwrap);
export const getCategoryDistribution = (siteId) =>
  api.get('/dashboard/category-distribution', { params: siteId ? { siteId } : {} }).then(unwrap);
export const getHazardTrends = (days = 30) =>
  api.get('/dashboard/hazard-trends', { params: { days } }).then(unwrap);
export const getSiteSummary = (siteId) =>
  api.get('/dashboard/site-summary', { params: { siteId } }).then(unwrap);
export const getRiskHeatmap = (siteId, days = 90) =>
  api
    .get('/dashboard/risk-heatmap', { params: { days, ...(siteId ? { siteId } : {}) } })
    .then(unwrap);
export const getZoneRiskMap = (siteId, days = 90) =>
  api.get('/dashboard/zones', { params: { siteId, days } }).then(unwrap);
export const getRecommendations = (siteId) =>
  api.get('/dashboard/recommendations', { params: { siteId } }).then(unwrap);

/* -------------------------------------------------------------- safety */
export const getWorkers = (siteId) =>
  api.get('/safety/workers', { params: siteId ? { siteId } : {} }).then(unwrap);
export const createWorker = (payload) => api.post('/safety/workers', payload).then(unwrap);
export const getSafetyAssessments = (params = {}) =>
  api.get('/safety/assessments', { params }).then(unwrap);
export const assignAssessmentWorker = (assessmentId, payload) =>
  api.patch(`/safety/assessments/${assessmentId}/worker`, payload).then(unwrap);
export const getSafetyAlerts = (params = {}) =>
  api.get('/safety/alerts', { params }).then(unwrap);
export const updateSafetyAlertStatus = (id, status, reviewedBy = 'Supervisor') =>
  api.patch(`/safety/alerts/${id}/status`, { status, reviewedBy }).then(unwrap);
export const getSafetyOverview = (siteId) =>
  api.get('/dashboard/safety-overview', { params: siteId ? { siteId } : {} }).then(unwrap);
export const getSafetyTrends = ({
  days = 30,
  weeks = 12,
  granularity = 'day',
  siteId,
} = {}) =>
  api
    .get('/dashboard/safety-trends', {
      params: { days, weeks, granularity, ...(siteId ? { siteId } : {}) },
    })
    .then(unwrap);

export const getSafetyBehavior = (siteId, days = 30) =>
  api.get('/safety/behavior', { params: { siteId, days } }).then(unwrap);
export const getZoneNames = (siteId) =>
  api.get('/safety/zones', { params: { siteId } }).then(unwrap);

/* ------------------------------------------------ attendance (Module 8) */
export const getAttendance = (siteId, params = {}) =>
  api.get('/safety/attendance', { params: { siteId, ...params } }).then(unwrap);
export const getAttendanceSummary = (siteId, days = 14) =>
  api.get('/safety/attendance/summary', { params: { siteId, days } }).then(unwrap);
export const recordAttendance = (payload) =>
  api.post('/safety/attendance', payload).then(unwrap);
export const checkOutAttendance = (id, siteId, payload = {}) =>
  api.patch(`/safety/attendance/${id}/checkout`, { siteId, ...payload }).then(unwrap);

/* ---------------------------------------------------- compliance & insurance */
export const getComplianceOverview = (siteId) =>
  api.get('/compliance/overview', { params: { siteId } }).then(unwrap);
export const runComplianceAssessment = (siteId, assessedBy = 'Supervisor') =>
  api.post('/compliance/assess', { siteId, assessedBy }).then(unwrap);
export const getComplianceChecks = (params = {}) =>
  api.get('/compliance/checks', { params }).then(unwrap);
export const resolveComplianceCheck = (id, payload = {}) =>
  api.patch(`/compliance/checks/${id}/resolve`, payload).then(unwrap);
export const getComplianceHistory = (siteId, limit = 10) =>
  api.get('/compliance/history', { params: { siteId, limit } }).then(unwrap);
export const getComplianceAssessment = (id) =>
  api.get(`/compliance/assessments/${id}`).then(unwrap);
export const getInsuranceCase = (siteId) =>
  api.get('/compliance/insurance', { params: { siteId } }).then(unwrap);
export const getInsurancePolicy = (siteId) =>
  api.get('/compliance/policy', { params: { siteId } }).then(unwrap);
export const saveInsurancePolicy = (payload) =>
  api.put('/compliance/policy', payload).then(unwrap);
export const getInsurancePolicies = (siteId) =>
  api.get('/compliance/policies', { params: { siteId } }).then(unwrap);
export const createInsurancePolicy = (payload) =>
  api.post('/compliance/policies', payload).then(unwrap);
export const updateInsurancePolicy = (id, payload) =>
  api.patch(`/compliance/policies/${id}`, payload).then(unwrap);
export const deleteInsurancePolicy = (id, siteId) =>
  api.delete(`/compliance/policies/${id}`, { params: { siteId } }).then(unwrap);

export const getInsuranceDocuments = (siteId) =>
  api.get('/compliance/documents', { params: { siteId } }).then(unwrap);
export const getInsuranceDocument = (id, siteId) =>
  api.get(`/compliance/documents/${id}`, { params: { siteId } }).then(unwrap);
export const uploadInsuranceDocument = (siteId, file, uploadedBy = 'Supervisor') => {
  const form = new FormData();
  form.append('siteId', siteId);
  form.append('uploadedBy', uploadedBy);
  form.append('document', file);
  return api
    .post('/compliance/documents', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 180000,
    })
    .then(unwrap);
};
export const confirmInsuranceExtraction = (id, siteId, payload) =>
  api
    .post(`/compliance/documents/${id}/confirm`, { siteId, ...payload })
    .then(unwrap);
export const discardInsuranceDocument = (id, siteId, reviewedBy = 'Supervisor') =>
  api
    .post(`/compliance/documents/${id}/discard`, { siteId, reviewedBy })
    .then(unwrap);
export const deleteInsuranceDocument = (id, siteId) =>
  api.delete(`/compliance/documents/${id}`, { params: { siteId } }).then(unwrap);
export const insuranceDocumentUrl = (id, siteId) =>
  `${api.defaults.baseURL}/compliance/documents/${id}/file?siteId=${encodeURIComponent(siteId)}`;
export const getIncidents = (siteId, params = {}) =>
  api.get('/compliance/incidents', { params: { siteId, ...params } }).then(unwrap);
export const createIncident = (payload) =>
  api.post('/compliance/incidents', payload).then(unwrap);
export const updateIncident = (id, payload) =>
  api.patch(`/compliance/incidents/${id}`, payload).then(unwrap);

export const getInspections = (siteId, params = {}) =>
  api.get('/compliance/inspections', { params: { siteId, ...params } }).then(unwrap);
export const getInspectionSummary = (siteId) =>
  api.get('/compliance/inspections/summary', { params: { siteId } }).then(unwrap);
export const createInspection = (payload) =>
  api.post('/compliance/inspections', payload).then(unwrap);
export const updateInspection = (id, payload) =>
  api.patch(`/compliance/inspections/${id}`, payload).then(unwrap);

/* --------------------------------------- notifications & mitigation (M8) */
export const getNotificationConfig = () =>
  api.get('/notifications/config').then(unwrap);
export const getNotifications = (params = {}) =>
  api.get('/notifications', { params }).then(unwrap);
export const getNotificationSummary = (siteId) =>
  api
    .get('/notifications/summary', { params: siteId ? { siteId } : {} })
    .then(unwrap);
export const sendTestNotification = (siteId) =>
  api.post('/notifications/test', siteId ? { siteId } : {}).then(unwrap);
export const retryNotification = (id) =>
  api.post(`/notifications/${id}/retry`).then(unwrap);

export const getMitigationTasks = (siteId, params = {}) =>
  api.get('/mitigation/tasks', { params: { siteId, ...params } }).then(unwrap);
export const getMitigationSummary = (siteId) =>
  api.get('/mitigation/summary', { params: { siteId } }).then(unwrap);
export const createMitigationTask = (payload) =>
  api.post('/mitigation/tasks', payload).then(unwrap);
export const updateMitigationTask = (id, payload) =>
  api.patch(`/mitigation/tasks/${id}`, payload).then(unwrap);
export const syncMitigationTasks = (siteId) =>
  api.post('/mitigation/sync', { siteId }).then(unwrap);

/* ------------------------------------------------------------- M4 executive */
export const getExecutiveOverview = (siteId) =>
  api.get('/executive/overview', { params: { siteId } }).then(unwrap);
export const getExecutiveTrends = (siteId, days = 30) =>
  api.get('/executive/trends', { params: { siteId, days } }).then(unwrap);
export const runProjectWorkflow = (siteId, payload = {}) =>
  api
    .post('/executive/orchestrate', { siteId, ...payload }, { timeout: 180_000 })
    .then(unwrap);
export const getProjectWorkflows = (siteId, params = {}) =>
  api.get('/executive/workflows', { params: { siteId, ...params } }).then(unwrap);
export const getProjectWorkflow = (id) =>
  api.get(`/executive/workflows/${id}`).then(unwrap);
export const retryProjectWorkflow = (id, payload = {}) =>
  api.post(`/executive/workflows/${id}/retry`, payload, { timeout: 180_000 }).then(unwrap);
export const getExecutiveAlerts = (params = {}) =>
  api.get('/executive/alerts', { params }).then(unwrap);
export const updateExecutiveAlertStatus = (id, status, reviewedBy = 'Supervisor') =>
  api.patch(`/executive/alerts/${id}/status`, { status, reviewedBy }).then(unwrap);
export const getDeploymentStatus = () =>
  api
    .get('/executive/deployment', { validateStatus: (status) => status === 200 || status === 503 })
    .then(unwrap);

/* -------------------------------------------------- risk intelligence engine */
export const getIntelligenceOverview = (siteId) =>
  api.get('/intelligence/overview', { params: { siteId } }).then(unwrap);
export const runIntelligenceAssessment = (siteId, generatedBy = 'Supervisor') =>
  api.post('/intelligence/assess', { siteId, generatedBy }).then(unwrap);
export const getIntelligenceHistory = (siteId, limit = 20) =>
  api.get('/intelligence/history', { params: { siteId, limit } }).then(unwrap);
export const getIntelligenceRun = (id) =>
  api.get(`/intelligence/${id}`).then(unwrap);

/* ------------------------------------------------------------------ reports */
export const getProjectReports = (params = {}) =>
  api.get('/reports', { params }).then(unwrap);
export const getLatestProjectReports = (siteId) =>
  api.get('/reports/latest', { params: { siteId } }).then(unwrap);
export const generateProjectReports = (siteId, payload = {}) =>
  api.post('/reports/generate', { siteId, ...payload }, { timeout: 180_000 }).then(unwrap);
export const getProjectReport = (id) => api.get(`/reports/${id}`).then(unwrap);
export const projectReportPdfUrl = (id) =>
  `${api.defaults.baseURL}/reports/${id}/pdf`;

/** Download a stored project report and return its filename. */
export function downloadProjectReportPdf(reportId) {
  return api
    .get(`/reports/${reportId}/pdf`, { responseType: 'blob' })
    .then((response) => {
      const disposition = response.headers?.['content-disposition'] || '';
      const match = /filename="([^"]+)"/.exec(disposition);
      return {
        blob: response.data,
        filename: match?.[1] || 'project-report.pdf',
      };
    });
}

/** Download the PDF compliance report and return its filename. */
export function downloadComplianceReport(siteId) {
  return api
    .get('/compliance/report', { params: { siteId }, responseType: 'blob' })
    .then((response) => {
      const disposition = response.headers?.['content-disposition'] || '';
      const match = /filename="([^"]+)"/.exec(disposition);
      return {
        blob: response.data,
        filename: match?.[1] || 'compliance-report.pdf',
      };
    });
}


export default {
  api,
  getHealth,
  getSites,
  getSite,
  createSite,
  updateSite,
  deleteSite,
  uploadAndAnalyze,
  uploadVideo,
  uploadSnapshot,
  uploadMedia,
  getImages,
  getImage,
  fileUrl,
  getHazards,
  getHazardsForSite,
  getHazard,
  updateHazardStatus,
  getOverview,
  getRiskDistribution,
  getCategoryDistribution,
  getHazardTrends,
  getSiteSummary,
  getRiskHeatmap,
  getZoneRiskMap,
  getRecommendations,
  getWorkers,
  createWorker,
  getSafetyAssessments,
  assignAssessmentWorker,
  getSafetyAlerts,
  updateSafetyAlertStatus,
  getSafetyOverview,
  getSafetyTrends,
  getSafetyBehavior,
  getZoneNames,
  getAttendance,
  getAttendanceSummary,
  recordAttendance,
  checkOutAttendance,
  getComplianceOverview,
  runComplianceAssessment,
  getComplianceChecks,
  resolveComplianceCheck,
  getComplianceHistory,
  getComplianceAssessment,
  getInsuranceCase,
  getInsurancePolicy,
  saveInsurancePolicy,
  createInsurancePolicy,
  updateInsurancePolicy,
  getIncidents,
  createIncident,
  updateIncident,
  getInspections,
  getInspectionSummary,
  createInspection,
  updateInspection,
  getNotificationConfig,
  getNotifications,
  getNotificationSummary,
  sendTestNotification,
  retryNotification,
  getMitigationTasks,
  getMitigationSummary,
  createMitigationTask,
  updateMitigationTask,
  syncMitigationTasks,
  downloadComplianceReport,
  getExecutiveOverview,
  getExecutiveTrends,
  runProjectWorkflow,
  getProjectWorkflows,
  getProjectWorkflow,
  retryProjectWorkflow,
  getExecutiveAlerts,
  updateExecutiveAlertStatus,
  getDeploymentStatus,
  getIntelligenceOverview,
  runIntelligenceAssessment,
  getIntelligenceHistory,
  getIntelligenceRun,
  getProjectReports,
  getLatestProjectReports,
  generateProjectReports,
  getProjectReport,
  projectReportPdfUrl,
  downloadProjectReportPdf,
  errorMessage,
};
