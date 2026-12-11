/**
 * 上传流程阶段与门禁单元测试（Phase 3B-9）。
 * 阶段只映射 useUploadFlow 的真实 phase，不模拟模型进度；真实 API 流程见 verify:data。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canStartUpload, currentStage, describeUploadFailure, STAGE_INDEX, STAGE_STEPS,
} from '../src/state/dataUploadStages.ts'

test('初始状态：未选文件时为 idle', () => {
  assert.equal(currentStage('idle', false, false), 'idle')
  assert.equal(STAGE_INDEX.idle, -1)
})

test('选择并通过预览检查后进入 ready，但还未上传', () => {
  assert.equal(currentStage('idle', false, true), 'ready')
  assert.equal(currentStage('idle', true, true), 'uploaded')
})

test('uploading 阶段不等于 Uploaded，也不等于 Completed', () => {
  const stage = currentStage('uploading', false, true)
  assert.equal(stage, 'uploading')
  assert.notEqual(stage, 'completed')
  assert.equal(STAGE_INDEX[stage], 1)
})

test('analyzing 与 fetching 都映射为真实的 Analyzing 阶段', () => {
  assert.equal(currentStage('analyzing', true, true), 'analyzing')
  assert.equal(currentStage('fetching', true, true), 'analyzing')
  assert.equal(STAGE_INDEX.analyzing, 2)
})

test('只有后端闭环返回 done 才显示 Completed', () => {
  assert.equal(currentStage('done', true, true), 'completed')
  assert.equal(STAGE_INDEX.completed, 3)
})

test('error 且未产生 batch_id 属于上传失败', () => {
  assert.equal(currentStage('error', false, true), 'upload_failed')
  assert.match(describeUploadFailure('upload_failed', 'HTTP 400', null), /^上传失败：HTTP 400/)
})

test('error 但已有 batch_id 属于分析失败，batch_id 不丢失', () => {
  assert.equal(currentStage('error', true, true), 'analysis_failed')
  const message = describeUploadFailure('analysis_failed', '推理失败', 'csv_abc123')
  assert.match(message, /上传成功/)
  assert.match(message, /csv_abc123/)
  assert.match(message, /分析失败/)
})

test('重复提交防护：忙、预览有错、模型未就绪都不允许上传', () => {
  assert.equal(canStartUpload(true, false, true), true)
  assert.equal(canStartUpload(true, true, true), false)
  assert.equal(canStartUpload(false, false, true), false)
  assert.equal(canStartUpload(true, false, false), false)
})

test('网络错误文案不冒充模型分析失败', () => {
  const message = describeUploadFailure('upload_failed', '无法连接后端服务', null)
  assert.match(message, /上传失败/)
  assert.doesNotMatch(message, /模型分析失败/)
})

test('阶段步骤顺序固定且不显示百分比', () => {
  assert.deepEqual(STAGE_STEPS.map((step) => step.key), ['ready', 'uploaded', 'analyzing', 'completed'])
  for (const step of STAGE_STEPS) assert.doesNotMatch(step.label, /%/)
})
