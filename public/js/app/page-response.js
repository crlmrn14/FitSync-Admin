export class Redirect { constructor(to) { this.to = to; } }
export class JsonOut { constructor(data, code = 200) { this.data = data; this.code = code; } }
export function redirect(to) { throw new Redirect(to); }
export function json_out(data, code = 200) { throw new JsonOut(data, code); }
