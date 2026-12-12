// 画面の下の Google AdSense 広告。ID を入れるまでは何も表示しない（場所も取らない）。
// AdSense の管理画面で発行した「パブリッシャー ID」と「広告ユニットの ID」を入れてください。
(function () {
  const ADSENSE_CLIENT = 'ca-pub-0807456611167337'; // 例: 'ca-pub-1234567890123456'
  const ADSENSE_SLOT = '3841836724'; // 例: '1234567890'

  // 広告を出さない人（作者・関係者）。公開リポジトリなので、メールアドレスは置かず SHA-256 のハッシュだけを置く。
  // 足す時: node -e "console.log(require('crypto').createHash('sha256').update('メール').digest('hex'))"
  const ADS_OFF_HASHES = [
    'e4617358e71ba0ee7eb211cf970afa87782efa2a02154751db58cc676195e6db',
    '40f0d370ebbb24990979a0d3a6e1ec10ac4b9d3b5ef5dbcd2bdfd4c2bec76755',
    'c1c6b6a911297e56908c55eb181b5e344ce9a64f7609b48a8b7e8051241c0da9',
    '4387d70cb8472d78b4b82336c09e2e6aaf0443f1e15ed8938459cf90f3e34ece',
  ];
  const ADS_OFF_KEY = 'ads-off';
  function adsOffStored() {
    try {
      return localStorage.getItem(ADS_OFF_KEY) === '1';
    } catch {
      return false;
    }
  }
  // ログインしたアカウントのメールを渡すと、広告を出さない人なら端末に覚えて、いまの広告も消す（app.js から呼ぶ）
  window.adsAllowlist = async function (email) {
    try {
      if (!email) return;
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email.trim().toLowerCase()));
      const hash = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
      const off = ADS_OFF_HASHES.includes(hash);
      if (off) localStorage.setItem(ADS_OFF_KEY, '1');
      else localStorage.removeItem(ADS_OFF_KEY);
      if (off) document.querySelector('.ad-banner')?.remove();
    } catch {
      // 調べられなくても、広告の出し方はそのまま
    }
  };

  // Android アプリ（Google Play 版の TWA）から開かれたか。TWA は最初の読み込みで referrer が
  // android-app://パッケージ名 になる。読み込み直すと消えるので、見つけたらそのタブの間は覚えておく。
  // アプリ内では AdSense を出さない（AdSense はウェブサイト向けで、アプリ内の広告は AdMob の扱いのため）。
  function isAndroidApp() {
    const key = 'opened-from-android-app';
    const fromApp = document.referrer.startsWith('android-app://');
    try {
      if (fromApp) sessionStorage.setItem(key, '1');
      return fromApp || sessionStorage.getItem(key) === '1';
    } catch {
      return fromApp;
    }
  }
  if (!ADSENSE_CLIENT || !ADSENSE_SLOT) return;
  if (isAndroidApp() || adsOffStored()) return;

  const shell = document.querySelector('.bottom-dock');
  if (!shell) return;

  const banner = document.createElement('div');
  banner.className = 'ad-banner';
  const ad = document.createElement('ins');
  ad.className = 'adsbygoogle';
  ad.dataset.adClient = ADSENSE_CLIENT;
  ad.dataset.adSlot = ADSENSE_SLOT;
  ad.style.cssText = 'display:inline-block;width:320px;height:50px';
  banner.append(ad);
  shell.insertBefore(banner, shell.firstChild);

  const script = document.createElement('script');
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(ADSENSE_CLIENT)}`;
  document.head.append(script);

  // 広告を読み出せない時（ブロック・未配信・時間切れ）は、空白を残さず、広告の枠ごと消す
  const removeBanner = () => banner.remove();
  script.onerror = removeBanner;
  new MutationObserver(() => {
    if (ad.dataset.adStatus === 'unfilled') removeBanner();
  }).observe(ad, { attributes: true, attributeFilter: ['data-ad-status'] });
  setTimeout(() => {
    if (ad.dataset.adStatus !== 'filled') removeBanner();
  }, 15000);

  try {
    (window.adsbygoogle = window.adsbygoogle || []).push({});
  } catch (error) {
    console.error('[ads]', error);
    removeBanner();
  }
})();
