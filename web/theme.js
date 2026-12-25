const saved = localStorage.getItem('theme');
// Some browsers darken pages without reporting a dark preference
const probe = document.createElement('i');
probe.style.cssText = 'display:none;color-scheme:light;background-color:canvas';
document.documentElement.append(probe);
const forced = getComputedStyle(probe).backgroundColor !== 'rgb(255, 255, 255)';
probe.remove();
const dark = saved ? saved === 'dark' : forced || matchMedia('(prefers-color-scheme: dark)').matches;
document.documentElement.classList.toggle('dark', dark);
