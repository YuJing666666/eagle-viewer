chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({id:'collect', title:'收藏到 Eagle', contexts:['image'], targetUrlPatterns:['https://*/*']});
});
chrome.action.onClicked.addListener(async tab => {
  if (!/^https?:\/\//.test(tab.url || '')) return;
  const origin = new URL(tab.url).origin;
  await chrome.storage.local.set({origin});
  await chrome.action.setBadgeText({text:'OK',tabId:tab.id});
});
chrome.contextMenus.onClicked.addListener(async info => {
  if (info.menuItemId !== 'collect' || !info.srcUrl?.startsWith('https://')) return;
  const {origin} = await chrome.storage.local.get('origin');
  if (!origin) {
    await chrome.action.setBadgeText({text:'绑定'});
    return;
  }
  chrome.tabs.create({url:origin+'/#capture='+encodeURIComponent(info.srcUrl)});
});
