/** 主题偏好（对齐 dsh AppearanceRow 的三选项）：light / dark / system（跟随系统） */
export type ThemePref = "light" | "dark" | "system";

const KEY = "pi-theme";

export function getThemePref(): ThemePref {
	const v = localStorage.getItem(KEY);
	return v === "light" || v === "dark" || v === "system" ? v : "system";
}

/** 把偏好解析为实际主题并落到 <html data-theme>（theme.css 的 :root[data-theme="light"] 覆盖暗色默认） */
function applyTheme() {
	const pref = getThemePref();
	const dark =
		pref === "dark" ||
		(pref === "system" && !matchMedia("(prefers-color-scheme: light)").matches);
	document.documentElement.dataset.theme = dark ? "dark" : "light";
}

export function setThemePref(pref: ThemePref) {
	localStorage.setItem(KEY, pref);
	applyTheme();
}

// 跟随系统时实时响应系统明暗切换
matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
	if (getThemePref() === "system") applyTheme();
});

export { applyTheme };
