// Photo inputs marked data-shrink="<max px>": shrink each chosen photo in the browser before upload (JPEG).
// Redrawing it on a canvas also drops location and camera details. Without JavaScript the
// server strips those details itself, so the forms work either way.
(() => {
  if (!window.DataTransfer || !window.createImageBitmap) return;
  async function shrink(file, max) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
    return blob ? new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  }
  for (const input of document.querySelectorAll('input[type=file][data-shrink]')) {
    const preview = input.dataset.preview ? document.getElementById(input.dataset.preview) : null;
    input.addEventListener('change', async () => {
      const files = [...(input.files || [])];
      if (!files.length) { if (preview) preview.hidden = true; return; }
      try {
        const out = await Promise.all(files.map((f) => shrink(f, Number(input.dataset.shrink) || 1600)));
        const dt = new DataTransfer();
        out.forEach((f) => dt.items.add(f));
        input.files = dt.files;
        if (preview && out[0].type === 'image/jpeg') {
          const r = new FileReader();
          r.onload = () => { preview.src = r.result; preview.hidden = false; };
          r.readAsDataURL(out[0]);
        }
      } catch { /* keep the original files; the server strips their details */ }
    });
  }
})();
