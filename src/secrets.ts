// API Key 的 SecretStorage 迁移（0.6.6，纯函数，可单测）：
// Obsidian 1.11.4+ 提供 app.secretStorage（本机加密存储，设置里只存
// secretId 引用）；旧版没有这个 API，回退 data.json 明文（行为与 ≤0.6.5
// 一致）。铁律：只有 setSecret 后 getSecret 读回一致，才允许把 data.json
// 里的明文清掉；任何一步失败都保留明文，绝不丢 Key。
import type { ModelProfile } from "./profiles";

/** app.secretStorage 的最小形状（旧版 Obsidian 上为 undefined） */
export interface SecretStore {
	getSecret(id: string): string | null;
	setSecret(id: string, secret: string): void;
}

/** SecretStorage 要求 id 为小写字母数字 + 可选连字符 */
export function isValidSecretId(id: unknown): id is string {
	return typeof id === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);
}

/** 由配置 id 生成默认 secretId（profile-2 → glossnote-profile-2） */
export function secretIdForProfileId(profileId: string): string {
	const slug = profileId
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return `glossnote-${slug || "default"}`;
}

/**
 * 给每套配置定 secretId：已有的合法且不重复就保留；缺失/非法/与别人
 * 重复的按配置 id 重新生成（仍冲突就加后缀）。返回新数组（有改动时）
 * 与是否改动过。只定 id，不碰 Key 本身。
 */
function assignSecretIds(profiles: ModelProfile[]): {
	profiles: ModelProfile[];
	changed: boolean;
} {
	const used = new Set<string>();
	let changed = false;
	const out = profiles.map((p) => {
		let id = isValidSecretId(p.secretId) ? p.secretId : null;
		if (id === null || used.has(id)) {
			id = secretIdForProfileId(p.id);
			let n = 2;
			while (used.has(id)) id = `${secretIdForProfileId(p.id)}-${n++}`;
			if (id !== p.secretId) changed = true;
		}
		used.add(id);
		return id === p.secretId ? p : { ...p, secretId: id };
	});
	return { profiles: out, changed };
}

/** 写 secret 并读回核对；抛错或读回不一致都算失败（调用方保留明文） */
function writeSecretVerified(
	store: SecretStore,
	id: string,
	secret: string
): boolean {
	try {
		store.setSecret(id, secret);
		return store.getSecret(id) === secret;
	} catch {
		return false;
	}
}

export interface ResolveSecretsResult {
	/** 内存中的配置（apiKey 已填好，可直接发请求） */
	profiles: ModelProfile[];
	/** 是否需要把结果写回 data.json（迁移了明文 / 补了 secretId） */
	needsPersist: boolean;
	/** 本次从明文迁移进 SecretStorage 的 Key 数 */
	migrated: number;
	/** 迁移失败、明文仍留在 data.json 的 Key 数 */
	failed: number;
}

/**
 * 启动时解析每套配置的 Key：
 * - data.json 里还有明文 Key：迁进 SecretStorage（写+读回核对），
 *   成功后标记 needsPersist，落盘时明文被清掉；失败保留明文原样。
 *   明文与已存 secret 不一致时以明文为准（它是用户最后填的）。
 * - 明文为空但有 secretId：从 SecretStorage 读回内存；读不到
 *   （换设备同步了 data.json、secret 不随同步）保持空，用户重填。
 * - 无 SecretStorage（旧版 Obsidian）：原样返回，明文继续用。
 */
export function resolveProfileSecrets(
	profiles: ModelProfile[],
	store: SecretStore | null
): ResolveSecretsResult {
	if (!store) {
		return { profiles, needsPersist: false, migrated: 0, failed: 0 };
	}
	const assigned = assignSecretIds(profiles);
	let migrated = 0;
	let failed = 0;
	const out = assigned.profiles.map((p) => {
		const secretId = p.secretId as string;
		if (p.apiKey !== "") {
			if (writeSecretVerified(store, secretId, p.apiKey)) {
				migrated++;
			} else {
				failed++;
			}
			return p;
		}
		let stored: string | null = null;
		try {
			stored = store.getSecret(secretId);
		} catch {
			stored = null;
		}
		return stored ? { ...p, apiKey: stored } : p;
	});
	return {
		profiles: out,
		needsPersist: assigned.changed || migrated > 0,
		migrated,
		failed,
	};
}

export interface PersistSecretsResult {
	/** 内存中的配置（补齐 secretId 后，apiKey 原样保留供发请求） */
	profiles: ModelProfile[];
	/** 写进 data.json 的配置：迁移成功的 apiKey 已清，只剩 secretId */
	forDisk: ModelProfile[];
	/** 写 secret 失败、明文仍落盘的 Key 数 */
	failed: number;
}

/**
 * 落盘前把 Key 同步进 SecretStorage 并组装 data.json 版本：
 * - 有 Key：写+读回核对，成功则落盘版 apiKey 清空；失败落盘版保留
 *   明文（宁可明文也不能丢 Key），failed 计数供上层提示。
 * - Key 已清空（用户清 Key / 换端点自动清）：把 secret 也清成空串，
 *   防下次启动旧 Key 复活。
 * - 无 SecretStorage：落盘版 = 内存版（明文，与旧版一致）。
 */
export function prepareProfilesForPersist(
	profiles: ModelProfile[],
	store: SecretStore | null
): PersistSecretsResult {
	if (!store) {
		return { profiles, forDisk: profiles, failed: 0 };
	}
	const assigned = assignSecretIds(profiles);
	let failed = 0;
	const forDisk = assigned.profiles.map((p) => {
		const secretId = p.secretId as string;
		if (p.apiKey === "") {
			// 清空也要同步：secret 里还有旧值就清掉（读不到/已空则不动）
			try {
				if (store.getSecret(secretId)) store.setSecret(secretId, "");
			} catch {
				// 清 secret 失败不阻塞落盘；下次启动读回的旧 Key
				// 会在设置页可见，用户可再清一次
			}
			return p;
		}
		if (writeSecretVerified(store, secretId, p.apiKey)) {
			return { ...p, apiKey: "" };
		}
		failed++;
		return p;
	});
	return { profiles: assigned.profiles, forDisk, failed };
}
