import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
	globalIgnores(["node_modules", "main.js", "release", "esbuild.config.mjs", "test"]),
	...obsidianmd.configs.recommended,
	{
		languageOptions: {
			parserOptions: {
				projectService: {
					allowDefaultProject: ["eslint.config.*"],
				},
			},
		},
	},
	{
		files: ["src/ai.ts"],
		rules: { "no-restricted-globals": "off", "obsidianmd/prefer-window-timers": "off" },
	},
	{
		files: ["src/main.ts"],
		rules: { "obsidianmd/prefer-active-doc": "off" },
	},
]);
// scoped 例外：ai.ts 流式 SSE 必须 fetch（requestUrl 不支持流式）、
// 定时器用裸 setTimeout 以便 Node 集成测试（假 SSE 服务器）直接跑 streamChat；
// main.ts 判弹出窗口必须与主窗口 document 比较。
