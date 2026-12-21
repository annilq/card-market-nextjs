import type { CollectionConfig } from 'payload'

import { moduleRead, roleAction } from '@/access/roles'

export const MarketSources: CollectionConfig = {
  slug: 'market-sources',
  labels: {
    singular: { zh: '行情源', en: 'Market source', ja: '相場ソース' },
    plural: { zh: '行情源', en: 'Market sources', ja: '相場ソース' },
  },
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'sourceKey', 'sourceType', 'enabled', 'updatedAt'],
    group: { zh: '行情', en: 'Market', ja: '相場' },
    description: {
      zh: '由采集项目同步的外部行情来源（X 账号、网站、手动上传图片）。来源类型决定观测参与市场价（大店）还是当地价（名古屋）。',
      en: 'External market sources synced from the collector (X accounts, websites, uploaded images). Source type decides whether observations feed market price or local price.',
      ja: '収集プロジェクトから同期される外部相場ソース（X アカウント・サイト・手動アップロード画像）。ソース種別で市場価格か地域価格かを決めます。',
    },
  },
  access: {
    read: moduleRead('market-sources', () => false),
    create: roleAction('market-sources', 'create'),
    update: roleAction('market-sources', 'update'),
    delete: roleAction('market-sources', 'delete'),
  },
  fields: [
    {
      name: 'sourceKey',
      label: { zh: '来源唯一键', en: 'Source key', ja: 'ソースキー' },
      type: 'text',
      required: true,
      unique: true,
      admin: {
        readOnly: true,
        description: {
          zh: '由采集项目提供，用于幂等同步；同一来源重复同步不会新建记录。',
          en: 'Provided by the collector for idempotent sync.',
          ja: '収集プロジェクトが冪等同期用に指定します。',
        },
      },
    },
    {
      name: 'name',
      label: { zh: '来源名称', en: 'Name', ja: 'ソース名' },
      type: 'text',
      required: true,
    },
    {
      name: 'sourceType',
      label: { zh: '来源类型', en: 'Source type', ja: 'ソース種別' },
      type: 'select',
      required: true,
      defaultValue: 'market',
      options: [
        { label: { zh: '市场（大店）', en: 'Market (large store)', ja: '市場（大手店）' }, value: 'market' },
        { label: { zh: '当地（名古屋）', en: 'Local (Nagoya)', ja: '地域（名古屋）' }, value: 'local' },
      ],
    },
    {
      name: 'kind',
      label: { zh: '抓取类型', en: 'Scrape kind', ja: '取得種別' },
      type: 'select',
      options: [
        { label: { zh: 'X 账号', en: 'X account', ja: 'X アカウント' }, value: 'x-account' },
        { label: { zh: '指定推文', en: 'X post', ja: '指定投稿' }, value: 'x-post' },
        { label: { zh: '网站列表', en: 'Web list', ja: 'サイト一覧' }, value: 'web-list' },
        { label: { zh: '指定网页', en: 'Web page', ja: '指定ページ' }, value: 'web-page' },
        { label: { zh: '上传图片', en: 'Image upload', ja: '画像アップロード' }, value: 'image-upload' },
      ],
    },
    {
      name: 'target',
      label: { zh: '抓取目标', en: 'Target', ja: '取得ターゲット' },
      type: 'text',
      admin: {
        description: {
          zh: 'X 账号 @handle、网站地址，或上传来源标识（manual-upload:market / manual-upload:local）。',
          en: 'X @handle, website URL, or upload source key (manual-upload:market / manual-upload:local).',
          ja: 'X の @handle、サイト URL、またはアップロード元キー（manual-upload:market / manual-upload:local）。',
        },
      },
    },
    {
      name: 'region',
      label: { zh: '地区 / 店名', en: 'Region / shop', ja: '地域 / 店名' },
      type: 'text',
    },
    {
      name: 'enabled',
      label: { zh: '启用', en: 'Enabled', ja: '有効' },
      type: 'checkbox',
      defaultValue: true,
      index: true,
    },
    {
      name: 'notes',
      label: { zh: '备注', en: 'Notes', ja: 'メモ' },
      type: 'textarea',
    },
  ],
}
