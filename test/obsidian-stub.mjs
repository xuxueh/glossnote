// 集成测试用 Obsidian API 桩：ai.ts 只 import requestUrl（/models 用），
// streamChat 走全局 fetch 不经过它。被调用说明测试走错了路，直接抛错。
export async function requestUrl() {
	throw new Error("obsidian-stub: requestUrl 不应在集成测试中被调用");
}
