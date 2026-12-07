import { STORAGE_KINDS, StorageKind } from '../../core/api/api-types';

export const STORAGE_KIND_LABELS: Record<StorageKind, string> = {
  wallet: 'Wallet',
  bank_account: 'Bank account',
  vault: 'Vault',
  home_savings: 'Home savings',
  savings: 'Savings',
  other: 'Other',
};

export const STORAGE_KIND_OPTIONS = STORAGE_KINDS.map((value) => ({
  value,
  label: STORAGE_KIND_LABELS[value],
}));
