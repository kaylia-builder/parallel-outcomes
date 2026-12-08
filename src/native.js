import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Browser } from '@capacitor/browser';
import { Keyboard } from '@capacitor/keyboard';
import { StatusBar, Style } from '@capacitor/status-bar';
import { createPersistence } from './persistence.js';

export const isNative = Capacitor.isNativePlatform();
const persistence = createPersistence(isNative ? {
  get: async key => (await Preferences.get({key})).value,
  set: async (key,value) => Preferences.set({key,value})
} : {
  get: async key => localStorage.getItem(key),
  set: async (key,value) => localStorage.setItem(key,value)
});
export const loadStoredAccount = key => persistence.get(key);
export const storeAccount = (key,value) => persistence.set(key,value);

export async function exportDocument(content, name, type) {
  if (isNative) {
    const {uri} = await Filesystem.writeFile({path:name,data:content,directory:Directory.Cache,encoding:Encoding.UTF8});
    try {
      await Share.share({title:'平行 · 导出数据',files:[uri],dialogTitle:'保存或分享文件'});
      return 'shared';
    } catch (error) {
      if (/cancel|dismiss/i.test(String(error?.message))) return 'cancelled';
      throw error;
    }
  }
  const url=URL.createObjectURL(new Blob([content],{type}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  return 'downloaded';
}

export async function initializeNative() {
  if (!isNative) return;
  document.documentElement.dataset.platform = 'ios';
  // Optional presentation plugins must never prevent the trading UI from loading.
  await Promise.allSettled([
    StatusBar.setStyle({style:Style.Light}),
    App.addListener('appStateChange',({isActive})=>{if(isActive)window.dispatchEvent(new Event('parallel-resume'));}),
    Keyboard.addListener('keyboardWillShow',()=>document.documentElement.classList.add('keyboard-open')),
    Keyboard.addListener('keyboardWillHide',()=>document.documentElement.classList.remove('keyboard-open'))
  ]);
  document.addEventListener('click',e=>{
    const link=e.target.closest('a[target="_blank"]');
    if (!link) return;
    const url=new URL(link.href);
    if(url.protocol !== 'https:') return;
    e.preventDefault();
    Browser.open({url:url.href,presentationStyle:'popover'}).catch(()=>{
      // Preserve a working fallback if Safari presentation is unavailable.
      window.open(url.href,'_system');
    });
  });
}
