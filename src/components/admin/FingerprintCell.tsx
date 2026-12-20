'use client'

import { Check, CircleX } from 'lucide-react'
import type { DefaultCellComponentProps } from 'payload'
import React from 'react'

import { useAdminT } from '@/lib/admin/i18n/use-admin-t'

export function FingerprintCell({ rowData }: DefaultCellComponentProps) {
  const t = useAdminT()
  const stored = (rowData as { imageFingerprints?: unknown } | undefined)?.imageFingerprints
  const hasFingerprint =
    Array.isArray(stored) &&
    stored.some(
      (entry) =>
        Boolean(entry) &&
        typeof entry === 'object' &&
        typeof (entry as { mediaId?: unknown }).mediaId === 'number',
    )
  const label = hasFingerprint ? t('fingerprint.has') : t('fingerprint.missing')

  return (
    <span
      aria-label={label}
      className={`admin-fingerprintcell${hasFingerprint ? ' admin-fingerprintcell--yes' : ' admin-fingerprintcell--no'}`}
      role="img"
      title={label}
    >
      {hasFingerprint ? (
        <Check aria-hidden="true" className="admin-fingerprintcell__icon" />
      ) : (
        <CircleX aria-hidden="true" className="admin-fingerprintcell__icon" />
      )}
    </span>
  )
}
