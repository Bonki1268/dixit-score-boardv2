// 桌面照片全螢幕檢視：蓋住整個畫面，點一下或按 Esc 關閉。
// 掛在 body 上，頁面重繪（有人送出、分數更新）時不會被關掉。
const photoViewer = (() => {
  let box = null;
  const close = () => { box?.remove(); box = null; };
  addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  return {
    open(src, alt) {
      close();
      box = document.createElement('div');
      box.className = 'viewer'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', alt);
      box.innerHTML = `<img src="${src}" alt="${alt}"><button class="secondary small">關閉</button>`;
      box.onclick = close;
      document.body.append(box);
      box.querySelector('button').focus();
    },
    /** 重拍就換成新照片，進下一回合（沒照片了）就關掉。 */
    sync(src) {
      if (!box) return;
      if (!src) close(); else box.querySelector('img').src = src;
    },
  };
})();

/** 可以點開全螢幕的照片。 */
function zoomablePhoto(src, alt, cls = '') {
  const img = document.createElement('img');
  img.src = src; img.alt = alt; img.className = `zoomable ${cls}`; img.tabIndex = 0;
  img.onclick = () => photoViewer.open(src, alt);
  img.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); photoViewer.open(src, alt); } };
  return img;
}
