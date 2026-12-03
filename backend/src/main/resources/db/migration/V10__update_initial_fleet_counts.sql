-- Actualiza la flota inicial oficial a 28 Autos (cap. 24), 52 Motos (cap. 8) y 64 Bicicletas (cap. 4).

UPDATE vehicle_types SET initial_units = 28, capacity = 24 WHERE type_code = 'AUTO';
UPDATE vehicle_types SET initial_units = 52, capacity = 8  WHERE type_code = 'MOTO';
UPDATE vehicle_types SET initial_units = 64, capacity = 4  WHERE type_code = 'BICI';

INSERT INTO vehicles (id, vehicle_code, vehicle_type_id, initial_pos_x, initial_pos_y)
SELECT
    ('00000000-0000-0000-0001-' || LPAD(n::TEXT, 12, '0'))::UUID,
    'TA' || LPAD(n::TEXT, 2, '0'),
    '00000000-0000-0000-0000-000000000101',
    27, 14
FROM generate_series(1, 28) AS n
ON CONFLICT (vehicle_code) DO NOTHING;

INSERT INTO vehicles (id, vehicle_code, vehicle_type_id, initial_pos_x, initial_pos_y)
SELECT
    ('00000000-0000-0000-0002-' || LPAD(n::TEXT, 12, '0'))::UUID,
    'TM' || LPAD(n::TEXT, 2, '0'),
    '00000000-0000-0000-0000-000000000102',
    27, 14
FROM generate_series(1, 52) AS n
ON CONFLICT (vehicle_code) DO NOTHING;

INSERT INTO vehicles (id, vehicle_code, vehicle_type_id, initial_pos_x, initial_pos_y)
SELECT
    ('00000000-0000-0000-0003-' || LPAD(n::TEXT, 12, '0'))::UUID,
    'TB' || LPAD(n::TEXT, 2, '0'),
    '00000000-0000-0000-0000-000000000103',
    27, 14
FROM generate_series(1, 64) AS n
ON CONFLICT (vehicle_code) DO NOTHING;

UPDATE official_master_config
SET payload = jsonb_set(
        jsonb_set(
            jsonb_set(payload, '{tipos,AUTO,cantidad}', '28'::jsonb),
            '{tipos,MOTO,cantidad}', '52'::jsonb
        ),
        '{tipos,BICI,cantidad}', '64'::jsonb
    ),
    updated_at = NOW()
WHERE id = 1;
