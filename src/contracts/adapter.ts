import type { Diagnostic } from "./diagnostic.js";
import type { Finding } from "./finding.js";
import type { AdapterProbe } from "./report.js";
import type { ResourceSnapshot } from "./resource.js";

export type AuditContext = {
  home: string;
  now: Date;
  auditId: string;
  signal?: AbortSignal;
};

export type CollectionResult = {
  resources: ResourceSnapshot[];
  diagnostics: Diagnostic[];
};

export type ResourceInspection = (context: AuditContext) => Promise<{
  snapshot: ResourceSnapshot;
  diagnostics: Diagnostic[];
}>;

export type CollectionObserver = {
  inspectSeparately?(resource: ResourceSnapshot, inspect: ResourceInspection): void;
  reportResource(resource: ResourceSnapshot): void;
  reportDiagnostic(diagnostic: Diagnostic): void;
};

export interface AuditAdapter {
  readonly id: string;
  markDiscoveryIncomplete?(): void;
  probe(context: AuditContext): Promise<AdapterProbe>;
  collect(
    context: AuditContext,
    probe: AdapterProbe,
    observer?: CollectionObserver,
  ): Promise<CollectionResult>;
  classify(context: AuditContext, resource: ResourceSnapshot): Promise<Finding>;
}
