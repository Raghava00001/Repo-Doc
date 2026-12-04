/** Throw from a route to send a specific status with a safe, user-facing message. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}
