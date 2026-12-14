// "Open your bank app" buttons on the payment screen.
//
// Nigerian banks do not offer a link that opens their app with the amount and
// account already filled in, so these buttons only open the app. The customer
// then pastes the account number and amount they copied here.
//
// Android: opens the installed app by its package name, or its Play Store
// page if it is not installed. iPhone/desktop: the buttons are hidden and
// the copy buttons are the way to go.
//
// To add a bank: find its package name in the Play Store URL
// (play.google.com/store/apps/details?id=THIS_PART) and add a line below.
// Please double-check each package name once; banks occasionally change them.
const BANK_APPS = [
  { name: 'OPay', pkg: 'team.opay.pay' },
  { name: 'Kuda', pkg: 'com.kudabank.app' },
  { name: 'PalmPay', pkg: 'com.transsnet.palmpay' },
  { name: 'GTBank', pkg: 'com.gtbank.gtworldv1' },
];

const BankApps = {
  isAndroid() {
    return /android/i.test(navigator.userAgent);
  },
  url(bank) {
    const store = `https://play.google.com/store/apps/details?id=${bank.pkg}`;
    return `intent://#Intent;package=${bank.pkg};S.browser_fallback_url=${encodeURIComponent(store)};end`;
  },
};
