import type { Pool, RowDataPacket } from "mysql2/promise";
import type { AccountSummary, AccountSummaryRow } from "@erp/shared";
import { listOrder } from "../database/list-order.js";
import { accountLedger } from "./ledger.js";
import { dailyCash } from "./cash.js";
import { cashJourney, cashJourneys } from "./cash-journey.js";
import type { CashJourneyQuery } from "./validation.js";
import { thirdPartyCheques, thirdPartyChequeDetail } from "./cheques.js";
import type { ChequeReportQuery } from "./validation.js";
import type { CashReportQuery } from "./validation.js";
import type { LedgerQuery } from "./validation.js";
import type { SummaryQuery } from "./validation.js";
import { reportMovement } from "./policy.js";

export function createReportStore(pool: Pool) {
  return {
    cashJourney: (q: CashJourneyQuery) => cashJourney(pool, q),
    cashJourneys: (box: string) => cashJourneys(pool, box),
    thirdPartyCheques: (q: ChequeReportQuery) => thirdPartyCheques(pool, q),
    thirdPartyChequeDetail: (id: string) => thirdPartyChequeDetail(pool, id),
    accountLedger: (q: LedgerQuery) => accountLedger(pool, q),
    dailyCash: (q: CashReportQuery) => dailyCash(pool, q),
    async accountSummary(q: SummaryQuery): Promise<AccountSummary> {
      const order = listOrder(
        q,
        {
          Cliente: "s.Cliente",
          ClienteNombre: "s.ClienteNombre",
          SaldoCobrar: "s.SaldoCobrar",
          SaldoPagar: "s.SaldoPagar",
          SaldoNeto: "(s.SaldoCobrar-s.SaldoPagar)",
        },
        "s.Cliente",
      );
      const params: string[] = [],
        filters: string[] = [
          reportMovement("a"),
          "a.Cuenta IN ('COBRAR','PAGAR')",
          "a.Naturaleza IN ('DEUDA','CREDITO')",
        ];
      if (q.Cliente) {
        filters.push("a.Cliente=?");
        params.push(q.Cliente);
      }
      if (q.ClienteTipo) {
        filters.push("cl.ClienteTipo=?");
        params.push(q.ClienteTipo);
      }
      if (q.q) {
        filters.push(
          "(cl.Codigo LIKE ? ESCAPE '!' OR cl.Nombre LIKE ? ESCAPE '!')",
        );
        params.push(
          ...Array<string>(2).fill("%" + q.q.replace(/[!%_]/g, "!$&") + "%"),
        );
      }
      // El crédito interno de cada cobro/pago ya reduce el saldo. Las afectaciones
      // se usan SOLO para el pendiente documental, nunca para restar otra vez.
      const grouped = `SELECT a.Cliente,cl.Nombre AS ClienteNombre,
        SUM(CASE WHEN a.Cuenta='COBRAR' THEN CASE WHEN a.Naturaleza='DEUDA' THEN a.Importe ELSE -a.Importe END ELSE 0 END) AS SaldoCobrar,
        SUM(CASE WHEN a.Cuenta='PAGAR' THEN CASE WHEN a.Naturaleza='DEUDA' THEN a.Importe ELSE -a.Importe END ELSE 0 END) AS SaldoPagar,
        SUM(CASE WHEN a.Cuenta='COBRAR' AND a.Naturaleza='DEUDA' THEN a.Importe-COALESCE(x.Aplicado,0) ELSE 0 END) AS PendienteCobrar,
        SUM(CASE WHEN a.Cuenta='PAGAR' AND a.Naturaleza='DEUDA' THEN a.Importe-COALESCE(x.Aplicado,0) ELSE 0 END) AS PendientePagar
        FROM CUENTACORRIENTE a JOIN CLIENTE cl ON cl.Codigo=a.Cliente
        LEFT JOIN (SELECT f.CuentaCorriente,SUM(f.Importe) AS Aplicado FROM CAJAMOVIMIENTOAFECTACION f
          JOIN CAJAMOVIMIENTO m ON m.IDTabla=f.CajaMovimiento WHERE ${reportMovement("m")} AND f.AnuladoEn IS NULL GROUP BY f.CuentaCorriente) x ON x.CuentaCorriente=a.IDTabla
        WHERE ${filters.join(" AND ")} GROUP BY a.Cliente,cl.Nombre`;
      const balanceFilter = {
        TODOS: "",
        DEUDOR: " WHERE s.SaldoCobrar - s.SaldoPagar > 0",
        ACREEDOR: " WHERE s.SaldoCobrar - s.SaldoPagar < 0",
      }[q.TipoSaldo];
      const c = await pool.getConnection();
      try {
        await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
        await c.query("START TRANSACTION READ ONLY");
        const [totals] = await c.execute<RowDataPacket[]>(
          `SELECT COUNT(*) AS total,COALESCE(SUM(s.SaldoCobrar),0) AS SaldoCobrar,COALESCE(SUM(s.SaldoPagar),0) AS SaldoPagar,COALESCE(SUM(s.SaldoCobrar-s.SaldoPagar),0) AS SaldoNeto FROM (${grouped}) s${balanceFilter}`,
          params,
        );
        const [rows] = await c.execute<RowDataPacket[]>(
          `SELECT s.*,s.SaldoCobrar-s.SaldoPagar AS SaldoNeto,
          s.PendienteCobrar-s.SaldoCobrar AS CreditoSinAplicarCobrar,s.PendientePagar-s.SaldoPagar AS CreditoSinAplicarPagar
          FROM (${grouped}) s${balanceFilter} ORDER BY ${order}${q.continuo ? "" : " LIMIT ? OFFSET ?"}`,
          [
            ...params,
            ...(q.continuo ? [] : [q.limite, (q.pagina - 1) * q.limite]),
          ],
        );
        await c.commit();
        const t = totals[0]!;
        return {
          registros: rows.map(
            (r) =>
              Object.fromEntries(
                Object.entries(r).map(([k, v]) => [k, String(v)]),
              ) as unknown as AccountSummaryRow,
          ),
          total: Number(t.total),
          pagina: q.continuo ? 1 : q.pagina,
          limite: q.continuo ? Math.max(1, Number(t.total)) : q.limite,
          consultadoEn: new Date().toISOString(),
          totales: {
            SaldoCobrar: String(t.SaldoCobrar),
            SaldoPagar: String(t.SaldoPagar),
            SaldoNeto: String(t.SaldoNeto),
          },
        };
      } catch (e) {
        await c.rollback();
        throw e;
      } finally {
        c.release();
      }
    },
  };
}
export type ReportStore = ReturnType<typeof createReportStore>;
