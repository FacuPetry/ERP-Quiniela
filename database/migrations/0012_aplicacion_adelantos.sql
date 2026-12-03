ALTER TABLE `CAJAMOVIMIENTOAFECTACION`
  ADD `EsAplicacionAdelanto` boolean DEFAULT false NOT NULL,
  ADD `AnuladoEn` datetime(6),
  ADD `AfectacionOriginal` int GENERATED ALWAYS AS (IF(EsAplicacionAdelanto, NULL, 1)) STORED,
  ADD CONSTRAINT `UQ_AFECTACION_Original` UNIQUE(`CajaMovimiento`,`CuentaCorriente`,`AfectacionOriginal`),
  DROP INDEX `UQ_AFECTACION_Movimiento_Cuenta`;
