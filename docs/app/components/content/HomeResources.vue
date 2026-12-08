<script setup lang="ts">
import type { FooterColumn } from '#ui/types'

const { locale } = useDocusI18n()
const site = useSiteConfig()
const { github } = useAppConfig()
const toast = useToast()
function label(zh: string, en: string) {
  return locale.value === 'zh-cn'
    ? zh
    : en
}
const page = (path: string) => `/${locale.value}/${path}`

async function copyMcpAddress() {
  const address = new URL('/mcp', site.url).href
  try {
    await navigator.clipboard.writeText(address)
    toast.add({
      title: label('已复制 MCP 地址', 'MCP URL copied'),
    })
  }
  catch {
    toast.add({
      title: label('请手动复制 MCP 地址', 'Copy the MCP URL manually'),
      description: address,
    })
  }
}

const columns = computed<FooterColumn[]>(() => [
  {
    label: label('文档', 'Documentation'),
    children: [
      {
        label: label('快速开始', 'Quick start'),
        to: page('start/getting-started'),
      },
      {
        label: label('配置参考', 'Configuration'),
        to: page('reference/configuration'),
      },
      {
        label: label('CLI 参考', 'CLI reference'),
        to: page('reference/cli'),
      },
    ],
  },
  {
    label: label('AI 资源', 'AI resources'),
    children: [
      {
        label: label('复制 MCP 地址', 'Copy MCP URL'),
        onClick: copyMcpAddress,
      },
      {
        label: label('英文索引 · llms.txt', 'Index · llms.txt'),
        to: '/llms.txt',
        external: true,
      },
      {
        label: label('英文全文 · llms-full.txt', 'Full text · llms-full.txt'),
        to: '/llms-full.txt',
        external: true,
      },
    ],
  },
  {
    label: label('项目', 'Project'),
    children: github
      ? [
          {
            label: label('GitHub 仓库', 'GitHub repository'),
            to: github.url,
          },
          {
            label: label('更新日志', 'Changelog'),
            to: page('project/changelog'),
          },
          {
            label: label('问题反馈', 'Report an issue'),
            to: `${github.url}/issues`,
          },
        ]
      : [],
  },
])
</script>

<template>
  <UContainer class="border-t border-default py-10 sm:py-12">
    <UFooterColumns
      :aria-label="label('文档与项目资源', 'Documentation and project resources')"
      :columns="columns"
      :ui="{ center: 'sm:grid sm:grid-cols-3 sm:grid-flow-row', list: 'mt-4 space-y-3' }"
    >
      <template #left>
        <img src="/xova-matrix-wordmark.svg" alt="Xova Matrix" width="140" height="24" class="scheme-light dark:scheme-dark">
        <p class="mt-3 text-sm text-muted">
          {{ label('多产品工作区的开发与构建工具', 'Development and builds for multi-product workspaces') }}
        </p>
      </template>
    </UFooterColumns>
  </UContainer>
</template>
