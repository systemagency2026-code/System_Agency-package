-- BIO-PAY-001: ejecutar en Supabase SQL Editor antes de probar pagos en Preview.
-- No elimina políticas existentes. Protege cambios directos de total_pagado.
-- IMPORTANTE: revisar compatibilidad con otras escrituras financieras antes de aplicar.
BEGIN;

CREATE TABLE IF NOT EXISTS public.biomax_pagos_grupales_auditoria (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id uuid NOT NULL,
  contenedor_id integer NOT NULL,
  total_pagado_anterior numeric NOT NULL,
  total_pagado_nuevo numeric NOT NULL,
  monto_aplicado numeric NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.biomax_pagos_grupales_auditoria ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.biomax_pagos_grupales_auditoria FROM PUBLIC, anon, authenticated;

-- Protección de columnas financieras. El operador solo puede sincronizar
-- costo_total con la suma REAL de los costos de bultos del contenedor.
-- No se autoriza una cifra arbitraria, ni modificar total_pagado.
-- IMPORTANTE: esta protección no reemplaza una auditoría de las políticas
-- de escritura de paquetes_bultos ni de otras tablas financieras.
CREATE OR REPLACE FUNCTION public.biomax_proteger_pago_contenedor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_operador boolean := false;
  v_total_bultos numeric;
BEGIN
  IF NEW.total_pagado IS DISTINCT FROM OLD.total_pagado THEN
    IF NOT private.es_admin() THEN
      RAISE EXCEPTION 'Solo SuperAdmin puede modificar total_pagado' USING ERRCODE='42501';
    END IF;
  END IF;

  IF NEW.costo_total IS DISTINCT FROM OLD.costo_total AND NOT private.es_admin() THEN
    SELECT EXISTS (
      SELECT 1 FROM public.perfiles p
      WHERE p.id = v_uid AND p.rol::text = 'operador' AND p.activo = true
    ) INTO v_operador;
    IF NOT v_operador THEN
      RAISE EXCEPTION 'No autorizado para modificar costo_total' USING ERRCODE='42501';
    END IF;
    SELECT COALESCE(SUM(COALESCE(b.costo,0)),0)
      INTO v_total_bultos
      FROM public.paquetes_bultos b WHERE b.corte_id = OLD.id;
    IF NEW.costo_total IS DISTINCT FROM v_total_bultos THEN
      RAISE EXCEPTION 'El costo_total debe coincidir con la suma de los bultos' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.biomax_proteger_pago_contenedor() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS biomax_validar_pago_contenedor ON public.cortes_contenedores;
CREATE TRIGGER biomax_validar_pago_contenedor BEFORE UPDATE ON public.cortes_contenedores
FOR EACH ROW EXECUTE FUNCTION public.biomax_proteger_pago_contenedor();


-- BIO-PAY-001: lectura diferenciada y escritura exclusiva de personal interno.
-- SuperAdmin y Operador ven todos los bultos; Agencia solo los suyos.
-- Las agencias no pueden INSERT/UPDATE/DELETE.
CREATE OR REPLACE FUNCTION public.biomax_es_gestor_bultos()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.perfiles p
    WHERE p.id = (SELECT auth.uid()) AND p.activo IS TRUE
      AND p.rol::text IN ('admin', 'operador')
  );
$$;
REVOKE ALL ON FUNCTION public.biomax_es_gestor_bultos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.biomax_es_gestor_bultos() TO authenticated;

-- SECURITY DEFINER permite evaluar el perfil sin depender de las RLS de perfiles.
-- Un agente activo solamente puede leer filas de su propia agencia_id.
CREATE OR REPLACE FUNCTION public.biomax_puede_ver_bulto(p_agencia_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.perfiles p
    WHERE p.id = (SELECT auth.uid()) AND p.activo IS TRUE
      AND (
        p.rol::text IN ('admin', 'operador')
        OR (p.rol::text = 'agente' AND p.agencia_id = p_agencia_id)
      )
  );
$$;
REVOKE ALL ON FUNCTION public.biomax_puede_ver_bulto(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.biomax_puede_ver_bulto(uuid) TO authenticated;

DROP POLICY IF EXISTS "Acceso total bultos admin" ON public.paquetes_bultos;
DROP POLICY IF EXISTS "Acceso total paquetes" ON public.paquetes_bultos;
DROP POLICY IF EXISTS "Politica_Acceso_Bultos" ON public.paquetes_bultos;
DROP POLICY IF EXISTS biomax_bultos_gestores ON public.paquetes_bultos;
DROP POLICY IF EXISTS biomax_bultos_lectura ON public.paquetes_bultos;
DROP POLICY IF EXISTS biomax_bultos_insertar ON public.paquetes_bultos;
DROP POLICY IF EXISTS biomax_bultos_actualizar ON public.paquetes_bultos;
DROP POLICY IF EXISTS biomax_bultos_eliminar ON public.paquetes_bultos;
CREATE POLICY biomax_bultos_lectura ON public.paquetes_bultos
  FOR SELECT TO authenticated
  USING (public.biomax_puede_ver_bulto(agencia_id));
CREATE POLICY biomax_bultos_insertar ON public.paquetes_bultos
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.biomax_es_gestor_bultos()));
CREATE POLICY biomax_bultos_actualizar ON public.paquetes_bultos
  FOR UPDATE TO authenticated
  USING ((SELECT public.biomax_es_gestor_bultos()))
  WITH CHECK ((SELECT public.biomax_es_gestor_bultos()));
CREATE POLICY biomax_bultos_eliminar ON public.paquetes_bultos
  FOR DELETE TO authenticated
  USING ((SELECT public.biomax_es_gestor_bultos()));

-- Revocar privilegios publicos innecesarios. RLS no protege TRUNCATE.
REVOKE ALL ON TABLE public.paquetes_bultos FROM PUBLIC, anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.paquetes_bultos FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.paquetes_bultos TO authenticated;

-- Proteccion adicional contra cambios de pagos individuales por Operador.
CREATE OR REPLACE FUNCTION public.biomax_proteger_costos_bultos()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.biomax_es_gestor_bultos() THEN
    RAISE EXCEPTION 'Solo SuperAdmin y Operador pueden gestionar bultos' USING ERRCODE='42501';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.pagado IS DISTINCT FROM OLD.pagado
     AND NOT private.es_admin() THEN
    RAISE EXCEPTION 'Solo SuperAdmin puede modificar el pago de un bulto' USING ERRCODE='42501';
  END IF;
  IF TG_OP = 'INSERT' THEN RETURN NEW; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.biomax_proteger_costos_bultos() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS biomax_validar_costos_bultos ON public.paquetes_bultos;
CREATE TRIGGER biomax_validar_costos_bultos
BEFORE INSERT OR UPDATE OR DELETE ON public.paquetes_bultos
FOR EACH ROW EXECUTE FUNCTION public.biomax_proteger_costos_bultos();

CREATE OR REPLACE FUNCTION public.biomax_pago_grupal_preview(p_ids integer[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record;
BEGIN
  IF NOT private.es_admin() THEN RAISE EXCEPTION 'Acceso exclusivo SuperAdmin' USING ERRCODE='42501'; END IF;
  IF p_ids IS NULL OR cardinality(p_ids) = 0 OR cardinality(p_ids) > 300
     OR cardinality(p_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_ids) AS x)
     OR array_position(p_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Selección inválida (1 a 300 IDs únicos)';
  END IF;
  SELECT count(*) AS cantidad, COALESCE(sum(greatest(coalesce(c.costo_total,0)-coalesce(c.total_pagado,0),0)),0) AS saldo_total
  INTO r FROM public.cortes_contenedores c WHERE c.id = ANY(p_ids);
  IF r.cantidad <> cardinality(p_ids) THEN RAISE EXCEPTION 'Contenedores no encontrados'; END IF;
  RETURN jsonb_build_object('cantidad',r.cantidad,'saldo_total',r.saldo_total);
END;
$$;

CREATE OR REPLACE FUNCTION public.biomax_pago_grupal_confirmar(p_ids integer[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record; n integer := 0; importe numeric := 0;
BEGIN
  IF NOT private.es_admin() THEN RAISE EXCEPTION 'Acceso exclusivo SuperAdmin' USING ERRCODE='42501'; END IF;
  IF p_ids IS NULL OR cardinality(p_ids)=0 OR cardinality(p_ids)>300
     OR cardinality(p_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_ids) AS x)
     OR array_position(p_ids,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Selección inválida (1 a 300 IDs únicos)';
  END IF;
  -- Bloquea filas y valida el lote completo; cualquier error revierte toda la transacción.
  FOR r IN SELECT id, coalesce(costo_total,0) AS costo, coalesce(total_pagado,0) AS pagado
           FROM public.cortes_contenedores WHERE id=ANY(p_ids) ORDER BY id FOR UPDATE
  LOOP
    n := n + 1;
    IF r.costo < 0 OR r.pagado < 0 OR r.pagado > r.costo THEN
      RAISE EXCEPTION 'Saldo inconsistente en contenedor %', r.id;
    END IF;
    IF r.costo > r.pagado THEN
      UPDATE public.cortes_contenedores SET total_pagado = r.costo WHERE id = r.id;
      INSERT INTO public.biomax_pagos_grupales_auditoria(usuario_id,contenedor_id,total_pagado_anterior,total_pagado_nuevo,monto_aplicado)
      VALUES (auth.uid(),r.id,r.pagado,r.costo,r.costo-r.pagado);
      importe := importe + (r.costo-r.pagado);
    END IF;
  END LOOP;
  IF n <> cardinality(p_ids) THEN RAISE EXCEPTION 'La selección cambió. Volvé a buscar.'; END IF;
  RETURN jsonb_build_object('cantidad',n,'importe_aplicado',importe);
END;
$$;
REVOKE ALL ON FUNCTION public.biomax_pago_grupal_preview(integer[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.biomax_pago_grupal_confirmar(integer[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.biomax_pago_grupal_preview(integer[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.biomax_pago_grupal_confirmar(integer[]) TO authenticated;
COMMIT;
