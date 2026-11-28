// "Type it in" form: shrink the chosen photo in the browser before upload (max 1600 px, JPEG).
// Redrawing it on a canvas also drops location and camera details. Without JavaScript the
// server strips those details itself, so the form works either way.
(() => {
  const input = document.getElementById('photo');
  const preview = document.getElementById('photo-preview');
  if (!input || !window.DataTransfer || !window.createImageBitmap) return;
  const MAX = 1600;
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file || !/^image\/(jpeg|png|webp)$/.test(file.type)) { if (preview) preview.hidden = true; return; }
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const scale = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
      if (!blob) return;
      const dt = new DataTransfer();
      dt.items.add(new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }));
      input.files = dt.files;
      if (preview) {
        const r = new FileReader();
        r.onload = () => { preview.src = r.result; preview.hidden = false; };
        r.readAsDataURL(blob);
      }
    } catch { /* keep the original file; the server strips its details */ }
  });
})();
