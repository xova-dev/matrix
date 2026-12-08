---
title: Matrix
description: 一个工作区可以交付多个产品。Matrix 根据产品和环境选择要运行的项目、注入配置并安排命令顺序；开发服务、构建和打包仍由项目自己的工具负责。
---

::u-page-hero

#title

Matrix

#description

一个工作区可以交付多个产品。Matrix 根据产品和环境选择要运行的项目、注入配置并安排命令顺序；开发服务、构建和打包仍由项目自己的工具负责。

#links

:::u-button{to="/zh-cn/start/getting-started" size="xl"}
运行第一个产品
:::
:::u-button{to="/zh-cn/reference/cli" color="neutral" variant="outline" size="xl"}
CLI 参考
:::
::

::u-container{class="pb-16"}
:::card-group
::card{title="用一个项目交付两个产品" icon="i-lucide-boxes" to="/zh-cn/start/two-products"}
复用 Web 项目，为每个产品配置自己的后端、版本和归档。
::
::card{title="组合多个项目" icon="i-lucide-workflow" to="/zh-cn/start/concepts"}
等 Web 服务就绪后再启动桌面进程。
::
::card{title="接入构建工具" icon="i-lucide-plug" to="/zh-cn/guides/integrations"}
应用已经通过宿主 API 读取环境变量时，可以直接沿用。需要在代码中导入带类型的构建快照（如 `virtual:matrix/runtime`）时，再接入 Matrix 适配器。
::
::card{title="收集构建产物" icon="i-lucide-package" to="/zh-cn/guides/execution"}
按目标安排执行顺序，决定何时归档或移动产物。
::
::card{title="定位运行故障" icon="i-lucide-list-checks" to="/zh-cn/guides/troubleshooting"}
从选中的产品出发，定位规划、宿主接入和执行阶段的问题。
::
:::
::

::home-resources
::
