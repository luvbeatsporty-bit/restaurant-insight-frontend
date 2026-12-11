/**
 * 统一 API 请求封装：所有请求经此发出，不做散落 fetch。
 * - baseURL 使用 /api 相对路径，由 Vite 代理转发至 FastAPI。
 * - 统一解析 FastAPI {"detail": "..."} 错误体。
 * - 统一 AbortController 超时与网络错误归一化。
 */
import type { ApiErrorBody } from '../types/api'

export class ApiError extends Error {
  readonly status: number
  readonly detail: string

  constructor(status: number, detail: string) {
    super(detail)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

export class ApiTimeoutError extends ApiError {
  constructor(timeoutMs: number) {
    super(408, `请求超时（${timeoutMs}ms），请稍后重试`)
    this.name = 'ApiTimeoutError'
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST'
  body?: BodyInit
  headers?: Record<string, string>
  timeoutMs?: number
  signal?: AbortSignal
}

const DEFAULT_TIMEOUT = 60_000

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const {
    method = 'GET',
    body,
    headers = {},
    timeoutMs = DEFAULT_TIMEOUT,
    signal,
  } = options

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onOuterAbort = () => controller.abort()
  signal?.addEventListener('abort', onOuterAbort)

  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method,
      body,
      headers: {
        ...(body !== undefined && !(body instanceof FormData)
          ? { 'Content-Type': 'application/json' }
          : {}),
        ...headers,
      },
      signal: controller.signal,
    })
  } catch (error) {
    if (controller.signal.aborted) {
      throw signal?.aborted ? new ApiError(0, '请求已取消') : new ApiTimeoutError(timeoutMs)
    }
    throw new ApiError(
      0,
      `无法连接后端服务，请确认 FastAPI 已在 8000 端口启动（${(error as Error).message}）`,
    )
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onOuterAbort)
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    payload = null
  }

  if (!response.ok) {
    const bodyObj = payload as ApiErrorBody | null
    const detail = bodyObj?.detail || `请求失败（HTTP ${response.status}）`
    throw new ApiError(response.status, detail)
  }

  return payload as T
}

export const apiClient = {
  get: <T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: BodyInit, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...options, method: 'POST', body }),
  /** JSON POST 便捷方法 */
  postJson: <T>(path: string, data: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, {
      ...options,
      method: 'POST',
      body: JSON.stringify(data),
      headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    }),
}

/** 把任意异常归一化为可展示文案 */
export function toErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.detail
  if (error instanceof Error) return error.message
  return '发生未知错误'
}
