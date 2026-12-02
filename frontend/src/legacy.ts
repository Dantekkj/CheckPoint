// Vite development compatibility. Production redirects these URLs in Express.
const legacyPage=location.pathname.split('/').pop()?.replace('.html','');
location.replace(`/#/${legacyPage==='login'?'dashboard':legacyPage||'dashboard'}`);
