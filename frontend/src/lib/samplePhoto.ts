/** Demo mode only: draws a synthetic yard photo so the upload pipeline can be shown without a car */
export function createSamplePhoto(angle: string, vin: string): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('Canvas is not available in this browser.'));

  ctx.fillStyle = '#8c8c8c';
  ctx.fillRect(0, 0, 1280, 720);
  ctx.fillStyle = '#46525f';
  ctx.fillRect(220, 270, 840, 290);
  ctx.fillStyle = '#a0afbe';
  ctx.fillRect(360, 180, 520, 110);
  ctx.fillStyle = '#161616';
  for (const x of [380, 900]) {
    ctx.beginPath();
    ctx.arc(x, 560, 68, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = '#f0f0f0';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(420, 380);
  ctx.lineTo(640, 394);
  ctx.stroke();
  ctx.fillStyle = '#1a1a1a';
  ctx.beginPath();
  ctx.ellipse(810, 420, 48, 30, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 28px sans-serif';
  ctx.fillText(`SAMPLE · ${angle.toUpperCase()} · ${vin.slice(-6)}`, 40, 60);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(new File([blob], `sample-${angle}.jpg`, { type: 'image/jpeg' }))
          : reject(new Error('Could not render the sample photo.')),
      'image/jpeg',
      0.9
    );
  });
}
