/**
 * KPI → Signal Chain Service — G-19 (FEAT-003)
 *
 * Orchestration seam that composes the existing canonical writers with the
 * pure KPI→Signal evaluator:
 *
 *   1. KPICanonicalWriter.write(kpi)                  — persist the KPI
 *   2. evaluateKpiForSignal(kpi)                      — decide breach + build Signal
 *   3. SignalCanonicalWriter.write(signal)            — persist the auto-Signal
 *   4. KPISignalChainWriter.linkKpiToSignal(...)      — record the KPI→Signal link
 *
 * The service takes the SAME NeonSqlFunction injection seam the writers use, so
 * unit tests pass a fake tagged-template function and assert on the SQL the
 * writers emit. Neon connectivity is NOT a hard requirement for tests.
 *
 * Honest-degradation: when the KPI carries no thresholds (or no clear
 * direction), the evaluator returns { breached: false } and NO Signal is
 * created — we never fabricate a breach.
 *
 * This does NOT redesign the writer classes or their record shapes; it only
 * composes them.
 */

import {
  KPICanonicalWriter,
  SignalCanonicalWriter,
  KPISignalChainWriter,
  type CanonicalKPIRecord,
  type CanonicalSignalRecord,
  type KPISignalWriteResult,
} from "./kpi-signal-writer";
import {
  evaluateKpiForSignal,
  type KpiEvaluationOptions,
  type KpiEvaluationResult,
} from "./kpi-signal-evaluator";

type NeonSqlFunction = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => PromiseLike<Record<string, unknown>[]>;

export interface KpiSignalChainResult {
  /** Result of writing the KPI record. */
  kpi: KPISignalWriteResult;
  /** Evaluation outcome (breach decision + honest-degradation reason). */
  evaluation: KpiEvaluationResult;
  /** Result of writing the auto-generated Signal, when a breach occurred. */
  signal?: KPISignalWriteResult;
  /** The Signal record that was written (for callers/tests), when breached. */
  signalRecord?: CanonicalSignalRecord;
  /** True when the KPI→Signal link row was recorded. */
  chainLinked: boolean;
}

export class KpiSignalChainService {
  private readonly kpiWriter: KPICanonicalWriter;
  private readonly signalWriter: SignalCanonicalWriter;
  private readonly chainWriter: KPISignalChainWriter;

  constructor(neonSql: NeonSqlFunction, d1?: D1Database) {
    this.kpiWriter = new KPICanonicalWriter(neonSql, d1);
    this.signalWriter = new SignalCanonicalWriter(neonSql, d1);
    this.chainWriter = new KPISignalChainWriter(neonSql);
  }

  /**
   * Write a canonical KPI and, if it breaches a threshold, auto-generate a
   * canonical Signal and record the KPI→Signal link.
   */
  async writeKpiAndEvaluate(
    kpi: CanonicalKPIRecord,
    options: KpiEvaluationOptions = {}
  ): Promise<KpiSignalChainResult> {
    const kpiResult = await this.kpiWriter.write(kpi);

    const evaluation = evaluateKpiForSignal(kpi, options);

    // Honest degradation: no breach (including no-threshold / no-direction) →
    // no Signal, no link. Never fabricate.
    if (!evaluation.breached || !evaluation.signal) {
      return {
        kpi: kpiResult,
        evaluation,
        chainLinked: false,
      };
    }

    const signalRecord = evaluation.signal;
    const signalResult = await this.signalWriter.write(signalRecord);

    let chainLinked = false;
    // Only link when the Signal actually persisted, keeping the chain honest.
    if (signalResult.success) {
      await this.chainWriter.linkKpiToSignal(
        kpi.tenant_id,
        kpi.kpi_id,
        kpi.metric_key,
        signalRecord.signal_id,
        signalRecord.signal_type
      );
      chainLinked = true;
    }

    return {
      kpi: kpiResult,
      evaluation,
      signal: signalResult,
      signalRecord,
      chainLinked,
    };
  }
}
