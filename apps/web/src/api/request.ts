export class RequestError extends Error {
	constructor(readonly status: number) {
		super("Request failed");
	}
}
export async function request(
	path: string,
	init?: RequestInit,
): Promise<unknown> {
	const r = await fetch(path, { ...init, credentials: "same-origin" });
	if (!r.ok) throw new RequestError(r.status);
	return r.status === 204 ? null : r.json();
}
