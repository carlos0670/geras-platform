export class HttpError extends Error {
  readonly status: 400 | 401 | 403

  constructor(status: 400 | 401 | 403, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}
