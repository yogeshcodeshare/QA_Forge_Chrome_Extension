/**
 * One-time microphone permission page. The side panel can't show Chrome's mic prompt,
 * so this normal tab asks once; afterwards voice notes work in the panel.
 */
const root = document.getElementById('root')!;
document.body.style.cssText = 'font:15px/1.5 system-ui,sans-serif;max-width:520px;margin:60px auto;padding:0 16px;color:#1d2430';
root.innerHTML = '<h1 style="font-size:20px">QA Forge: allow the microphone</h1><p id="msg">Chrome will ask to use your microphone for voice notes while recording.</p>';
const msg = document.getElementById('msg')!;

navigator.mediaDevices
  .getUserMedia({ audio: true })
  .then((stream) => {
    stream.getTracks().forEach((t) => t.stop());
    msg.textContent = '✓ Microphone allowed. You can close this tab and turn on the mic in the QA Forge panel.';
    setTimeout(() => window.close(), 2500);
  })
  .catch((e: Error) => {
    msg.textContent = `Microphone not allowed (${e.name}). You can change this in Chrome's site settings for the extension, or keep typing notes instead.`;
  });
