import { AlertTriangle, CheckCircle2, Clock, ShieldAlert, XCircle } from 'lucide-react';
import type {
  BatchStatus,
  JobOrderStatus,
  QaStatus,
  RecipeStatus,
  StepRecordStatus
} from '../types';

interface StatusLabelProps {
  status: QaStatus | BatchStatus | RecipeStatus | JobOrderStatus | StepRecordStatus;
}

export function StatusLabel({ status }: StatusLabelProps) {
  if (status === 'Released' || status === 'Approved' || status === 'Completed') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{status}</span>
      </span>
    );
  }
  if (
    status === 'Quarantine' ||
    status === 'QA Review' ||
    status === 'QA Hold' ||
    status === 'Draft' ||
    status === 'Pending'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>{status}</span>
      </span>
    );
  }
  if (
    status === 'In Progress' ||
    status === 'In Production' ||
    status === 'Planned' ||
    status === 'Open' ||
    status === 'Pending QA'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0047B3] whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>{status}</span>
      </span>
    );
  }
  if (status === 'Hold' || status === 'Rejected' || status === 'Deviation') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 whitespace-nowrap">
        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
        <span>{status}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 whitespace-nowrap">
      <XCircle className="w-3.5 h-3.5 shrink-0" />
      <span>{status}</span>
    </span>
  );
}
