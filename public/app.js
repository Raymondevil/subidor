const drop = document.getElementById('drop');
const fileInput = document.getElementById('file');
const btn = document.getElementById('btn');
const bar = document.getElementById('bar');
const statusEl = document.getElementById('status');
const tokenInput = document.getElementById('token');
const rememberBox = document.getElementById('remember');
const overwriteBox = document.getElementById('overwrite-box');
const overwriteMsg = document.getElementById('overwrite-msg');
const overwriteInput = document.getElementById('overwrite');
const cancelBtn = document.getElementById('cancel-btn');

const CHUNK_SIZE = 10 * 1024 * 1024; // 10 MB por fragmento (óptimo para red móvil y Cloudflare)
let selectedFiles = [];
let currentFileIndex = 0;
let fileAlreadyExists = false;
let overwritePromptActive = false;
let isUploading = false;
let isCancelled = false;
let activeXhr = null;
let currentUploadId = null;

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function getUploadId(file) {
  const str = `${file.name}_${file.size}_${file.lastModified}`;
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash |= 0;
  }
  const cleanName = file.name.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 16);
  return `${cleanName}_${Math.abs(hash)}_${file.size}`;
}

const savedToken = localStorage.getItem('uploadToken');
if (savedToken) {
  tokenInput.value = savedToken;
  rememberBox.checked = true;
}
rememberBox.addEventListener('change', () => {
  if (!rememberBox.checked) localStorage.removeItem('uploadToken');
});

drop.addEventListener('click', () => {
  if (!isUploading) fileInput.click();
});
drop.addEventListener('dragover', e => { e.preventDefault(); if (!isUploading) drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => {
  e.preventDefault();
  drop.classList.remove('over');
  if (!isUploading && e.dataTransfer.files.length) setFiles(e.dataTransfer.files);
});
fileInput.addEventListener('change', () => {
  if (fileInput.files.length) setFiles(fileInput.files);
});

async function checkExistence(file) {
  const token = tokenInput.value;
  if (!token) return null;
  try {
    const res = await fetch(`/check-file?filename=${encodeURIComponent(file.name)}`, {
      headers: { 'x-upload-token': token }
    });
    if (res.ok) return await res.json();
  } catch (err) {
    console.error('Error al comprobar archivo:', err);
  }
  return null;
}

async function fetchUploadStatus(uploadId) {
  const token = tokenInput.value;
  if (!token || !uploadId) return null;
  try {
    const res = await fetch(`/upload-status?uploadId=${encodeURIComponent(uploadId)}`, {
      headers: { 'x-upload-token': token }
    });
    if (res.ok) return await res.json();
  } catch (err) {
    console.error('Error al consultar estado de fragmentos:', err);
  }
  return null;
}

function selectedSummary() {
  const total = selectedFiles.reduce((sum, file) => sum + file.size, 0);
  return selectedFiles.length === 1
    ? `Seleccionado: ${selectedFiles[0].name} (${formatBytes(total)})`
    : `${selectedFiles.length} archivos seleccionados (${formatBytes(total)})`;
}

function setFiles(files) {
  selectedFiles = Array.from(files);
  currentFileIndex = 0;
  currentUploadId = null;
  drop.textContent = selectedSummary();
  cancelBtn.style.display = 'block';
  cancelBtn.className = '';
  cancelBtn.textContent = 'Cancelar';
  overwriteBox.style.display = 'none';
  overwriteInput.checked = false;
  overwritePromptActive = false;
  btn.disabled = false;
  btn.className = '';
  btn.textContent = selectedFiles.length === 1 ? 'Subir' : `Subir ${selectedFiles.length} archivos`;
  statusEl.textContent = '';
}

tokenInput.addEventListener('input', () => {
  if (selectedFiles.length && !isUploading && !overwritePromptActive) btn.disabled = false;
});

overwriteInput.addEventListener('change', () => {
  if (overwriteInput.checked && overwritePromptActive) {
    btn.disabled = false;
    btn.className = 'warning';
    btn.textContent = selectedFiles.length > 1 ? 'Sobrescribir archivos existentes' : 'Sobrescribir archivo';
  } else if (overwritePromptActive) {
    btn.disabled = true;
    btn.className = '';
    btn.textContent = 'Elige si deseas sobrescribir';
  }
});

function resetUploader(keepStatus = false) {
  selectedFiles = [];
  currentFileIndex = 0;
  fileAlreadyExists = false;
  isUploading = false;
  isCancelled = false;
  activeXhr = null;
  currentUploadId = null;
  overwritePromptActive = false;
  fileInput.value = '';
  drop.textContent = '📁 Toca para elegir fotos o videos';
  overwriteBox.style.display = 'none';
  overwriteInput.checked = false;
  btn.disabled = true;
  btn.className = '';
  btn.textContent = 'Subir';
  cancelBtn.style.display = 'none';
  cancelBtn.className = '';
  cancelBtn.textContent = 'Cancelar';
  bar.style.display = 'none';
  bar.value = 0;
  if (!keepStatus) {
    statusEl.textContent = '';
  }
}

cancelBtn.addEventListener('click', async () => {
  if (isUploading) {
    isCancelled = true;
    if (activeXhr) {
      activeXhr.abort();
      activeXhr = null;
    }
  } else {
    if (currentUploadId && tokenInput.value) {
      try {
        await fetch(`/cancel-upload?uploadId=${encodeURIComponent(currentUploadId)}`, {
          method: 'POST',
          headers: { 'x-upload-token': tokenInput.value }
        });
      } catch (e) { }
    }
    resetUploader(false);
    statusEl.textContent = 'Selección cancelada';
    statusEl.style.color = '#aaa';
  }
});

function uploadChunkWithProgress({ chunkBlob, chunkIndex, totalChunks, token, uploadId, filename, overwrite, onProgress }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    activeXhr = xhr;

    xhr.open('POST', '/upload-chunk');
    xhr.setRequestHeader('x-upload-token', token);
    xhr.setRequestHeader('x-upload-id', uploadId);
    xhr.setRequestHeader('x-chunk-index', chunkIndex.toString());
    xhr.setRequestHeader('x-total-chunks', totalChunks.toString());
    xhr.setRequestHeader('x-filename', encodeURIComponent(filename));
    if (overwrite) {
      xhr.setRequestHeader('x-overwrite', 'true');
    }

    xhr.upload.addEventListener('progress', e => {
      if (e.lengthComputable && onProgress) {
        onProgress(e.loaded);
      }
    });

    xhr.onload = () => {
      activeXhr = null;
      try {
        const res = JSON.parse(xhr.responseText);
        if (xhr.status === 200) {
          resolve(res);
        } else {
          reject(new Error(res.error || `Error ${xhr.status}`));
        }
      } catch {
        reject(new Error('Respuesta inesperada del servidor'));
      }
    };

    xhr.onerror = () => {
      activeXhr = null;
      reject(new Error('Error de conexión al enviar fragmento'));
    };

    xhr.onabort = () => {
      activeXhr = null;
      reject(new Error('Cancelado'));
    };

    xhr.send(chunkBlob);
  });
}

btn.addEventListener('click', async () => {
  if (!selectedFiles.length || isUploading) return;
  const token = tokenInput.value;
  if (!token) {
    statusEl.textContent = '✖ Debes ingresar la clave de acceso';
    statusEl.style.color = '#ff5555';
    return;
  }
  if (selectedFiles.some(file => file.size === 0)) {
    statusEl.textContent = '✖ No se pueden subir archivos vacíos';
    statusEl.style.color = '#ff5555';
    return;
  }
  if (rememberBox.checked) localStorage.setItem('uploadToken', token);

  isUploading = true;
  isCancelled = false;
  btn.disabled = true;
  cancelBtn.style.display = 'block';
  cancelBtn.className = 'uploading';
  cancelBtn.textContent = 'Cancelar subida';
  bar.style.display = 'block';

  const totalBatchSize = selectedFiles.reduce((sum, file) => sum + file.size, 0);
  let completedBatchBytes = selectedFiles.slice(0, currentFileIndex).reduce((sum, file) => sum + file.size, 0);
  let skipped = 0;

  for (; currentFileIndex < selectedFiles.length && !isCancelled; currentFileIndex++) {
    const file = selectedFiles[currentFileIndex];
    currentUploadId = getUploadId(file);
    if (!overwriteInput.checked) {
      const check = await checkExistence(file);
      if (check && check.exists) {
        overwritePromptActive = true;
        overwriteBox.style.display = 'block';
        overwriteMsg.textContent = `⚠️ “${file.name}” ya existe en el servidor.`;
        overwriteInput.checked = false;
        btn.disabled = true;
        btn.className = '';
        btn.textContent = 'Elige si deseas sobrescribir';
        isUploading = false;
        cancelBtn.className = '';
        cancelBtn.textContent = 'Cancelar';
        statusEl.textContent = 'Confirma la sobrescritura para continuar, o cancela la selección.';
        statusEl.style.color = '#f5c066';
        return;
      }
    }

    const totalSize = file.size;
    const totalChunks = Math.ceil(totalSize / CHUNK_SIZE);
    let uploadedChunksSet = new Set();
    const chunkStatus = await fetchUploadStatus(currentUploadId);
    if (chunkStatus && chunkStatus.uploadedChunks) uploadedChunksSet = new Set(chunkStatus.uploadedChunks);
    let uploadedBytes = 0;
    for (let i = 0; i < totalChunks; i++) {
      if (uploadedChunksSet.has(i)) uploadedBytes += Math.min(CHUNK_SIZE, totalSize - i * CHUNK_SIZE);
    }

    for (let chunkIndex = 0; chunkIndex < totalChunks && !isCancelled; chunkIndex++) {
      if (uploadedChunksSet.has(chunkIndex)) continue;
      const start = chunkIndex * CHUNK_SIZE;
      const end = Math.min(start + CHUNK_SIZE, totalSize);
      try {
        await uploadChunkWithProgress({
          chunkBlob: file.slice(start, end), chunkIndex, totalChunks, token, uploadId: currentUploadId,
          filename: file.name, overwrite: overwriteInput.checked,
          onProgress: loaded => {
            const batchProgress = completedBatchBytes + uploadedBytes + loaded;
            bar.value = Math.min(99, Math.round((batchProgress / totalBatchSize) * 100));
            statusEl.textContent = `Subiendo ${currentFileIndex + 1}/${selectedFiles.length}: ${file.name} (parte ${chunkIndex + 1}/${totalChunks})`;
            statusEl.style.color = '#eee';
          }
        });
        uploadedBytes += end - start;
      } catch (err) {
        if (isCancelled) break;
        console.error('Error subiendo fragmento:', err);
        isUploading = false;
        btn.disabled = false;
        btn.className = '';
        btn.textContent = 'Reanudar subida';
        cancelBtn.className = '';
        cancelBtn.textContent = 'Cancelar';
        statusEl.textContent = `✖ Pausado en ${file.name}: ${err.message || 'Error de conexión'}. Puedes reanudar.`;
        statusEl.style.color = '#ff5555';
        return;
      }
    }
    if (isCancelled) break;
    completedBatchBytes += totalSize;
  }

  isUploading = false;

  if (isCancelled) {
    const pct = Math.round((completedBatchBytes / totalBatchSize) * 100);
    bar.value = pct;
    statusEl.textContent = `⏹ Subida pausada (${pct}% completado). Puedes reanudarla cuando quieras.`;
    statusEl.style.color = '#f5c066';
    btn.disabled = false;
    btn.className = '';
    btn.textContent = `Reanudar subida (${pct}%)`;
    cancelBtn.className = '';
    cancelBtn.textContent = 'Cancelar';
    return;
  }

  // Todo completado exitosamente
  bar.value = 100;
  statusEl.textContent = `✔ ${selectedFiles.length - skipped} archivo(s) subido(s) correctamente${skipped ? `; ${skipped} ya existía(n) y se omitió/omitieron.` : '.'}`;
  statusEl.style.color = '#44ff88';
  resetUploader(true);
});

