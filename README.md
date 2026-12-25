# OLMS 在线学习管理系统 · 1.1 版

## 项目简介

OLMS 是一个网页版在线学习管理系统，是宋卡王子大学（PSU）977-332 课程的期末项目，作者 Xiao Ma。

- **老师**：管理课程、发布资料、布置作业和测验、评分、签到
- **学生**：选课、交作业、做测验、签到、查看成绩单和 GPA
- **管理员**：管理账号、审核付款凭证、导出报表、查看系统状态

系统由 9 个微服务组成，每个服务有自己的 MySQL 数据库，服务之间通过 RabbitMQ 事件通信。前端使用 React，界面支持中文、英文和泰文。安装 Docker Desktop 后，一条命令就能启动：

```bash
docker compose up -d --build
```

然后在浏览器打开 http://localhost:8080 。

![学生选课时的事件流程](docs/OLMS_1.1_EventFlow.png)

> **说明**：系统中的示例学生 Xiao Ma 和 Shine Bo Bo 都是虚构的演示角色，他们的成绩、签到和付款等数据也都是虚构的，仅用于演示和测试。

## 项目文档

| 文档 | 内容 |
|---|---|
| [项目概览](docs/OLMS_1.1_Overview.pdf) | 两页，介绍系统和架构 |
| [需求规格说明书（SRS 1.0）](docs/OLMS_1.0_Requirements_SRS.pdf) | 项目的全部需求 |
| [需求完成报告](docs/OLMS_1.1_RequirementsCompletionReport_EN.pdf)（[Word](docs/OLMS_1.1_RequirementsCompletionReport_EN.docx)） | 77 条需求的完成情况 |
| [测试计划与报告](docs/OLMS_1.1_TestReport.pdf) | 129 个测试用例及结果 |
| [使用说明](OLMS_1.1_HowToUse_使用说明.docx) | 启动、停止、重置和测试（中英双语） |

以下是详细的英文说明。

---

# OLMS – Online Learning Management System · release 1.1

OLMS is a web application where **teachers** run their classes, **students** study and hand in work,
and an **administrator** manages users, payments and the health of the system.
It was built for Prince of Songkla University (977-332 Software Testing & SCM, final project)
from the requirements in *OLMS Software Requirements Specification v1.0* (Part I).

| | |
|---|---|
| Author | Xiao Ma (6730613037) |
| Version | **1.1** (24 November 2026) – see [Version history](#9-version-history) |
| Architecture | 9 microservices · one MySQL database per service · RabbitMQ events · React front end · Docker Compose |
| Tests | 129 test cases – 34 unit, 26 integration, 69 system – all passed |

---

## Contents

1. [What OLMS does](#1-what-olms-does)
2. [Start it in 3 steps](#2-start-it-in-3-steps)
3. [Sample accounts and a 5-minute tour](#3-sample-accounts-and-a-5-minute-tour)
4. [How it is built](#4-how-it-is-built)
5. [What is in this folder](#5-what-is-in-this-folder)
6. [The nine services](#6-the-nine-services)
7. [Running the tests](#7-running-the-tests)
8. [Troubleshooting](#8-troubleshooting)
9. [Version history](#9-version-history)

---

## 1. What OLMS does

| Who | Main things they can do |
|---|---|
| **Student** | Enroll in classes (a paid class needs a payment proof), see what is due next, hand in assignments (several files, every version is kept), take timed quizzes, check in to lessons with a 6-digit code, discuss in a class forum, send messages, see the calendar, transcript and GPA. Gets a **warning when the GPA is below 2.00** and a **reminder after a missed check-in**. |
| **Teacher** | Create and copy classes, organise them in weeks, upload materials and links, post announcements, create assignments (late days, group work) and quizzes (5 question types, question bank, shuffle, time limit), score work with feedback, run check-ins, import students from CSV, end a class and give final grades. |
| **Administrator** | Enable / disable accounts and reset passwords, end classes, **approve or reject payment proofs**, build and export **reports** (CSV), read **issues** reported by users, watch the **system status** of every service and queue, and read the **event log**. |
| **Everyone** | Light / dark theme, **English / ไทย / 中文** interface, search, notifications (bell), *Report issue* button. |

## 2. Start it in 3 steps

You only need **Docker Desktop** (Windows, macOS or Linux), about 4 GB of free memory, and free ports 8080 and 15672.

1. Start Docker Desktop and wait until it says *Engine running*.
2. In this folder, double-click **`start-microservices.bat`** (or run `docker compose up -d --build`).
   The first start downloads images and takes a few minutes; later starts take about one minute.
3. Open **http://localhost:8080**.

To stop: `stop-microservices.bat` (data is kept). To go back to the clean sample data: `reset-data-now.bat` (deletes all data).

## 3. Sample accounts and a 5-minute tour

| Role | User name | Password |
|---|---|---|
| Administrator | `Admin` | `admin1234` |
| Teacher | `Liu` | `1234567890` |
| Student | `Xiao Ma` | `6730613037` |
| Student | `Shine Bo Bo` | `6730613035` (has a D grade, so she sees the GPA warning) |

> **Note:** the sample students Xiao Ma and Shine Bo Bo are fictional demo characters. Their grades, attendance and payments are made up for demonstration and testing only.

Use a separate browser window (or a private window) for each account – the login is stored per browser.

1. **Liu** → *Software Engineering* → *Attendance* → *Start check-in*. A 6-digit code appears.
2. **Xiao Ma** → bell shows *Check-in is open* → enter the code. Then *My classes* → **977-112 Database Systems** (fee 1,500 THB) → *Choose payment proof* → *Send proof & enroll*.
3. **Liu** → *Close check-in now*. Shine Bo Bo did not check in, so she gets a reminder.
4. **Admin** → *Payments* → *Approve*. Xiao Ma is now enrolled and notified. *Event log* shows every step as an event.
5. **Shine Bo Bo** → red GPA warning and orange attendance reminder at the top; try the language buttons at the bottom right.

## 4. How it is built

```
                    Browser (React 18 single-page app)
                                   │  http://localhost:8080
                                   ▼
                ┌──────────────────────────────────────┐
                │ frontend: nginx = web server + API    │
                │ gateway (/api/<service>/… → service)  │
                └──────────────────────────────────────┘
       │          │           │         │        │         │        │        │        │
     auth      course    assignment   quiz  attendance  message  forum  notification audit
       │          │           │         │        │         │        │        │        │
    auth_db  course_db  assignment_db quiz_db  …_db      …_db    …_db     …_db    audit_db
       └──────────┴───────────┴─────────┴────────┴─────────┴────────┴────────┴────────┘
                         RabbitMQ – topic exchange "olms.events"
                         (one durable queue per subscribing service)
```

The three rules of the design:

1. **Each service owns its data.** It has its own MySQL database and nobody else reads it.
2. **Services never call each other.** They publish events to RabbitMQ (for example `enrollment.created`) and other services react to them.
   If a service needs someone else's data (for example the list of students in a class), it keeps a read-only copy that the events keep up to date.
3. **A failure stays local.** If one service stops, the others keep working; its events wait in its queue and are processed when it comes back (tested in `check-resilience.bat`).

Example – a student pays for a class:

```
Student uploads proof ──► course-service   (saves it, publishes payment.submitted)
Admin approves        ──► course-service   (adds the enrollment, publishes payment.approved + enrollment.created)
                              ├──► assignment / quiz / attendance / message / forum  (student may now use the class)
                              ├──► notification-service  ("Payment approved – you are enrolled")
                              └──► audit-service         (stored in the event log)
```

## 5. What is in this folder

```
olms-microservices-v2/
├── README.md                  this file
├── docker-compose.yml         the whole system: 20 containers + 3 test containers
├── start-microservices.bat    build and start everything            (docker compose up -d --build)
├── stop-microservices.bat     stop, keep the data                   (docker compose down)
├── reset-data-now.bat         delete all data, restore sample data  (down -v, then up)
├── reset-data.bat             same, but asks first
├── logs-microservices.bat     save the logs of all services to logs/
├── run-tests.bat              34 unit tests + 67 API tests
├── check-resilience.bat       fault-isolation test (stops and restarts forum-service)
├── check-performance.bat      load test with 300 simultaneous users
│
├── auth-service/              ┐
├── course-service/            │
├── assignment-service/        │  the nine microservices – all have the same layout:
├── quiz-service/              │    index.js     REST API + event handlers
├── attendance-service/        │    lib.js       pure rules (grading, GPA, codes …) – unit tested
├── message-service/           │    schema.sql   the service's own tables
├── forum-service/             │    common/      database, RabbitMQ, JWT and health-check helpers
├── notification-service/      │    Dockerfile, package.json
├── audit-service/             ┘
│
├── frontend/
│   ├── Dockerfile, nginx.conf the web server and API gateway
│   ├── public/psu-logo.png    university emblem
│   └── src/
│       ├── App.jsx            top bar and page switching
│       ├── api.js             calls to the gateway, login session
│       ├── pages/student/     classes, class page, submit work, quiz, transcript
│       ├── pages/teacher/     classes, class tools, quiz builder, scoring
│       ├── pages/admin/       users, classes, payments, reports, issues, status, event log
│       ├── components/        shared parts (attendance, forum, alerts, language switch …)
│       ├── i18n.js, i18n-dict.json   English / Thai / Chinese translation
│       └── theme.js, index.css       PSU colours, light / dark theme
│
├── tests/
│   ├── unit/run-unit.mjs      unit tests of every lib.js
│   ├── run.mjs                integration and system tests through the gateway
│   ├── resilience.mjs         fault-isolation test
│   ├── perf/load.mjs          300-user load test
│   └── report/                generated reports (.md and .json) – not kept in git
└── logs/                      output of the .bat files – not kept in git
```

## 6. The nine services

| Service | Responsibility | Publishes | Listens to |
|---|---|---|---|
| auth-service | Register, log in (JWT), profile and password; admin disables / enables accounts | user.registered, user.updated, user.status_changed | – |
| course-service | Classes, enroll / drop, CSV import, weeks, materials, announcements, copy / end class, grades, transcript and GPA, **class fee and payment proofs** | course.\*, enrollment.\*, announcement.created, material.uploaded, module.deleted, **payment.submitted / approved / rejected** | user.\* |
| assignment-service | Assignments, late days, multi-file submissions with versions, groups, scores and feedback | assignment.\*, submission.created, submission.scored | user.\*, course.\*, enrollment.\*, module.deleted |
| quiz-service | Quizzes (5 question types), automatic and manual grading, question bank, shuffle, time limit | quiz.created, quiz.submitted, quiz.graded | user.\*, course.\*, enrollment.\*, module.deleted |
| attendance-service | Check-ins with 6-digit codes, attendance rate, **missed check-ins** | attendance.opened, attendance.checked_in, **attendance.closed** | user.\*, course.\*, enrollment.\* |
| message-service | Private messages between people in the same class | message.sent | user.\*, course.\*, enrollment.\* |
| forum-service | Discussion board per class | forum.thread_created, forum.replied | user.\*, course.\*, enrollment.\* |
| notification-service | Turns events into notifications for each user (bell) | – | assignment, submission, quiz, announcement, material, course, enrollment, **attendance.closed, payment.\*** |
| audit-service | Event log of everything, system status, **issues (Report issue)**, **report templates** | – | `#` (all events) |

RabbitMQ management page: http://localhost:15672 (guest / guest).

## 7. Running the tests

Start the system first, then:

| Double-click | What it does | Time | Report |
|---|---|---|---|
| `run-tests.bat` | 34 unit tests + 67 API tests (integration and system) | ~1 min | `tests/report/unit-report.md`, `tests/report/test-report.md` |
| `check-resilience.bat` | Stops forum-service, checks the rest still works and no event is lost, starts it again | ~1 min | `tests/report/resilience-report.md` |
| `check-performance.bat` | 300 virtual users for 60 s; checks error rate, page load p95 ≤ 3 s, search ≤ 1 s | ~1.5 min | `tests/report/perf-report.md` |

The tests create their own accounts and classes, so they can be repeated. Run `reset-data-now.bat` afterwards if you want a clean demo.
The full test plan and results are in **OLMS_TestPlan_Report_v1.2.docx** (project library: `SI/Testing`).

## 8. Troubleshooting

| Problem | What to do |
|---|---|
| Page is blank or shows *502 Bad Gateway* right after starting | A service is still starting – wait 30 seconds and press Ctrl+F5 |
| Logged out right after logging in | Another account logged in in the same browser – use a private window |
| A service shows *down* in *System status* | `docker compose restart <service>`; its events wait in RabbitMQ and are processed afterwards |
| Port 8080 is already used | Close the other program, or change `8080:80` in `docker-compose.yml` |
| Interface is in Thai or Chinese | Use the EN / ไทย / 中文 buttons at the bottom right |
| Want the original sample data back | `reset-data-now.bat` |

## 9. Version history

| Version | Date | Changes |
|---|---|---|
| 1.0 | 2026-11-23 | Nine services, all product use cases of the SRS (PUC-01 – PUC-05); 114 tests passed |
| **1.1** | 2026-11-24 | Backward-compatible additions: payment-proof enrollment (FR-05), GPA warning and attendance reminder (G-02), PSU look (LAF-01), light / dark switch (LAF-03), English / Thai / Chinese (UH-03), report builder (MR-01), *Report issue* (MR-03), colourful admin dashboard; 7 new API tests and a 300-user load test – 129 tests passed |

Every change is a Git commit (`git log`). The SRS, overview, test report and requirements report are in [`docs/`](docs/); the other project documents are in the Google Drive project library **OLMS_ProjectLibrary**.
