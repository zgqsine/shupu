import { preloadRecovery } from './workspace-store.js';

import { joinWorkspace } from './workspace-access.js';

joinWorkspace().then(preloadRecovery).then(() => import('./app.js')).catch(error => {
  document.getElementById('status')!.textContent = '工作台启动失败：' + error.message;
  throw error;
});
