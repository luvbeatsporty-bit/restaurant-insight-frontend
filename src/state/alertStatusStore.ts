/**
 * Issue Alerts 处理状态持久化（Phase 3B-4）。
 *
 * 处理状态是餐厅经营者的人工操作，不是模型预测结果，也不是 sentiment。
 * 存储键：batch_id + 原始 aspect（精确字符串）二级映射，批次之间、aspect 之间互不影响。
 *
 * 限制：仅保存在当前浏览器 localStorage，不同步其他设备，不是云端协作或多用户同步。
 * 容错：localStorage 不可用或既有数据损坏时返回空状态，不覆盖、不崩溃。
 */
const STORAGE_KEY = 'ri.alertStatus.v1'

export type AlertStatus = 'pending' | 'in_progress' | 'resolved'

export const ALERT_STATUS_VALUES: AlertStatus[] = ['pending', 'in_progress', 'resolved']

export const ALERT_STATUS_LABEL: Record<AlertStatus, string> = {
  pending: '待处理',
  in_progress: '处理中',
  resolved: '已解决',
}

/** { batch_id: { 原始aspect: AlertStatus } } */
export type AlertStatusMap = Record<string, Record<string, AlertStatus>>

export function isAlertStatus(value: unknown): value is AlertStatus {
  return typeof value === 'string' && (ALERT_STATUS_VALUES as string[]).includes(value)
}

/** 解析可能为损坏内容的原始字符串；任何异常都降级为空映射，不抛错。 */
export function parseAlertStatusMap(raw: string | null): AlertStatusMap {
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: AlertStatusMap = {}
    for (const [batchId, aspects] of Object.entries(parsed as Record<string, unknown>)) {
      if (!aspects || typeof aspects !== 'object' || Array.isArray(aspects)) continue
      const cleanAspects: Record<string, AlertStatus> = {}
      for (const [aspect, status] of Object.entries(aspects as Record<string, unknown>)) {
        if (isAlertStatus(status)) cleanAspects[aspect] = status
      }
      if (Object.keys(cleanAspects).length > 0) result[batchId] = cleanAspects
    }
    return result
  } catch {
    return {}
  }
}

export function loadAlertStatusMap(): AlertStatusMap {
  try {
    return parseAlertStatusMap(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return {}
  }
}

export function saveAlertStatusMap(map: AlertStatusMap): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    // 存储不可用（隐私模式/超限）时静默降级：仅内存保留本次会话状态
  }
}

/** 读取某批次某原始 aspect 的处理状态；未设置时默认 pending。 */
export function getAlertStatus(map: AlertStatusMap, batchId: string, aspect: string): AlertStatus {
  return map[batchId]?.[aspect] ?? 'pending'
}

/**
 * 设置处理状态，返回新的映射（不可变更新）。
 * 不改其他 batch_id / aspect 的状态；重新计算提醒不调用本函数，故已有状态不会被覆盖。
 */
export function setAlertStatus(
  map: AlertStatusMap,
  batchId: string,
  aspect: string,
  status: AlertStatus,
): AlertStatusMap {
  return {
    ...map,
    [batchId]: {
      ...(map[batchId] ?? {}),
      [aspect]: status,
    },
  }
}
