# Restaurant Insight

一个由 AI 驱动的餐厅评论智能分析平台，帮助餐厅管理者分析顾客评论、识别反复出现的问题、理解用餐体验，并管理改进行动。

> **注意：** 本仓库**仅包含前端**。界面会与一个独立的 FastAPI 后端通信，由后端执行 CSV 处理和真实的 NLP 模型推理。仅下载本前端**无法**进行 AI 评论分析 —— 需要运行中的后端和模型（参见[后端要求](#7-后端要求)）。

---

## 1. 项目概述

Restaurant Insight 将原始餐厅评论转化为结构化、可执行的反馈。它从每条评论中抽取方面词（Aspect Terms，例如 food、service、waiting time）及其情感，然后通过八个专注的模块呈现结果 —— 从高层概览到问题告警和改进任务跟踪。

该平台面向餐厅管理者和餐厅运营人员。模型基于餐厅评论训练，适用于**英文**顾客反馈。这是一个**本地优先（local-first）**、研究性质的项目：数据和推理都保留在运行后端的机器上，没有云服务、账户体系或多用户协作 API。

---

## 2. 核心功能

共八个模块，每个模块在单页应用中都有对应的路由：

| 模块 | 路由 | 功能说明 |
|---|---|---|
| **Overview** | `/` | 所选批次的评论、方面实例和情感分布的汇总视图。 |
| **Aspect Analysis** | `/aspects` | 方面词聚合及正面/负面排序。 |
| **Review Explorer** | `/reviews` | 浏览原始评论，支持按情感/方面筛选和搜索。 |
| **Customer Insights** | `/customers` | 评论级别的情感模式与方面共现分析，并提供可追溯的证据。 |
| **Issue Alerts** | `/alerts` | 针对可能需要关注的反复出现的负面反馈发出告警。 |
| **Action Tracking** | `/actions` | 创建并跟踪改进任务（负责人、优先级、状态、解决方案）。 |
| **Reports** | `/reports` | 生成报告，并通过浏览器打印对话框导出 PDF。 |
| **Data Management** | `/data` | CSV 上传、预览、模型分析与批次历史管理。 |

界面中显示的所有数值均基于所选 `batch_id` 的真实后端结果计算得出；任务和告警状态存储在浏览器本地。

---

## 产品截图

以下所有截图均来自真实分析批次（30 条演示餐厅评论），由 FastAPI 后端使用 TAG-BERT 模型处理得到 —— 并非模拟界面或生成图片。

<table>
<tr>
<td align="center" width="50%"><strong>Overview</strong><br><img src="docs/screenshots/overview.png" alt="Overview" width="440"><br><em>当前批次的汇总 KPI 与情感分布。</em></td>
<td align="center" width="50%"><strong>Aspect Analysis</strong><br><img src="docs/screenshots/aspect-analysis.png" alt="Aspect Analysis" width="440"><br><em>方面排序及正面/负面情感拆分。</em></td>
</tr>
<tr>
<td align="center" width="50%"><strong>Review Explorer</strong><br><img src="docs/screenshots/review-explorer.png" alt="Review Explorer" width="440"><br><em>浏览带有情感和方面标签的原始评论。</em></td>
<td align="center" width="50%"><strong>Issue Alerts</strong><br><img src="docs/screenshots/issue-alerts.png" alt="Issue Alerts" width="440"><br><em>将反复出现的负面反馈归集为值得关注的问题。</em></td>
</tr>
<tr>
<td align="center" width="50%"><strong>Action Tracking</strong><br><img src="docs/screenshots/action-tracking.png" alt="Action Tracking" width="440"><br><em>在浏览器本地创建并跟踪改进任务。</em></td>
<td align="center" width="50%"><strong>Reports</strong><br><img src="docs/screenshots/reports.png" alt="Reports" width="440"><br><em>生成分析洞察报告并导出为 PDF。</em></td>
</tr>
<tr>
<td align="center" width="50%"><strong>Aspect Summary</strong><br><img src="docs/screenshots/overview-aspect-summary.png" alt="Aspect Summary" width="440"><br><em>各方面的评论数量与情感比例一览。</em></td>
<td align="center" width="50%"><strong>Sentiment Distribution</strong><br><img src="docs/screenshots/aspect-sentiment-distribution.png" alt="Sentiment Distribution" width="440"><br><em>所有抽取方面的正面/负面占比。</em></td>
</tr>
<tr>
<td align="center" width="50%"><strong>Alerts &amp; Batches</strong><br><img src="docs/screenshots/overview-alerts-and-batches.png" alt="Alerts and Batches" width="440"><br><em>最常出现的问题及近期分析批次历史。</em></td>
<td align="center" width="50%"><strong>Top Feedback</strong><br><img src="docs/screenshots/aspect-feedback-highlights.png" alt="Top Feedback" width="440"><br><em>排名最高的正面与负面方面并列展示。</em></td>
</tr>
<tr>
<td align="center" width="50%"><strong>Aspect Filter</strong><br><img src="docs/screenshots/review-explorer-aspect-filter.png" alt="Aspect Filter" width="440"><br><em>按方面和情感筛选评论列表。</em></td>
<td align="center" width="50%"></td>
</tr>
</table>

---

## 3. 技术栈

- **前端：** React 18、TypeScript、Vite、原生 CSS
- **图表：** Recharts
- **图标：** lucide-react
- **路由：** React Router
- **测试：** Node.js 内置测试运行器（配合 TypeScript 类型剥离）

未使用 UI 组件框架；样式全部使用原生 CSS 编写。

---

## 4. 系统架构

系统分为三层：

```
┌──────────────┐   HTTP /api    ┌────────────────┐   inference   ┌────────────────────┐
│   Frontend   │  ───────────▶  │    Backend     │  ───────────▶ │   NLP Model        │
│ React + TS   │               │ Python/FastAPI │               │ TAG-BERT (ABSA)    │
│ + Vite :5173 │  ◀───────────  │   REST :8000   │  ◀─────────── │ BERT-based model   │
└──────────────┘   JSON         └────────────────┘   results     └────────────────────┘
```

- **前端（本仓库）：** React + TypeScript + Vite，运行在 `5173` 端口。它负责渲染界面，并通过统一的 `/api` 客户端调用后端。开发环境下，Vite 会将 `/api` 代理到 `http://127.0.0.1:8000` 的后端（可通过 `RI_BACKEND_URL` 环境变量配置）。
- **后端（独立）：** Python + FastAPI，运行在 `8000` 端口。它负责 CSV 解析与校验、在本地存储上传文件和结果 JSON、提供 REST API，并调用 NLP 模型执行真实推理。
- **NLP 模型（独立）：** 一个冻结的、基于 TAG-BERT / BERT 的方面级情感分析（Aspect-Based Sentiment Analysis，ABSA）模型。它负责抽取方面词并预测情感；由后端以只读方式加载，**不**包含在本仓库中。

前端**不**包含后端、模型或任何模型权重，无法单独执行情感分析。

---

## 5. 项目目录结构

```
frontend/
├── index.html              # HTML entry (loads /src/main.tsx)
├── package.json            # Dependencies and npm scripts
├── package-lock.json       # Locked dependency versions
├── vite.config.ts          # Vite dev server, /api proxy, preview config
├── tsconfig.json           # TypeScript config (app)
├── tsconfig.node.json      # TypeScript config (build tooling)
├── src/
│   ├── main.tsx            # React root
│   ├── App.tsx             # Router and eight page routes
│   ├── api/                # API client and endpoint definitions
│   ├── components/         # Shared layout, common, and upload components
│   ├── pages/              # The eight feature modules
│   ├── state/              # Data hooks, statistics helpers, localStorage stores
│   ├── styles/             # Global CSS
│   └── types/              # Shared TypeScript types
└── tests/                  # Unit tests and verification scripts
```

---

## 6. 快速开始

环境要求：Node.js 和 npm。

```bash
# Install dependencies
npm install

# Start the development server (http://127.0.0.1:5173)
npm run dev
```

其他常用命令：

```bash
npm run typecheck   # TypeScript type check
npm run build       # Production build (tsc -b && vite build)
npm run preview     # Preview the production build locally
```

单独打开前端可以看到界面，但依赖数据的页面需要后端支持。要运行完整的分析流程，请按下文所述启动 FastAPI 后端并加载模型，然后打开 `http://127.0.0.1:5173/data` 上传 CSV。

> 请勿通过 `file://` 直接打开 `index.html`。应用必须通过 Vite 提供服务，以便 ES modules 和 `/api` 请求能够正确解析。

---

## 7. 后端要求

本前端依赖单独运行的后端。要使用真实的分析功能，需要：

- 一个 **FastAPI 后端**，在 `/api` 下提供 REST API（健康检查、上传、分析、任务、统计、评论、报告导出），监听 `8000` 端口。
- 由后端加载的**冻结的 TAG-BERT / BERT 系 ABSA 模型**，用于方面抽取和情感预测。
- 由后端管理的本地 CSV 上传与结果存储目录。

后端和模型**不属于本仓库**，需要单独获取和配置。如果后端未运行，前端仍能加载，但页面会提示服务不可用。所有数据和推理都保留在运行后端的本机上；没有云存储或账户体系。

---

## 8. 当前限制

请在以下边界范围内解读结果：

- 系统主要面向**英文餐厅评论**；其他语言未经验证。
- 模型**不输出置信度分数** —— 不显示概率值。
- **Conflict** 情感类别的可靠性有限，**不**作为可靠的告警信号。
- 长评论可能会在 `max_length=128` 处**被截断**，因此可能遗漏后面的方面词。
- 方面词由模型以自由文本形式抽取，并非固定的类别体系；类别映射仅为近似结果。
- 本项目**不是已部署的云端多用户 SaaS**。批次历史、任务和告警状态保存在当前浏览器的 localStorage 中；没有账户体系或多用户同步。
- 后端未提供批次列表、批次删除或原始 CSV 下载 API；在本地移除批次不会删除服务端文件。

---

## 9. 未来改进

后续工作思路（尚未实现）：

- 对生产构建进行代码分割，减小主 chunk 体积。
- 改进方面类别映射，不再依赖近似规则。
- 针对格式错误的 CSV 文件，提供更清晰的校验和错误提示。
- 探索托管版、多用户版本的部署方案，并配备完善的认证与存储能力。
- 在更多语言和领域上评估模型。

目前没有公开部署地址或线上演示。
