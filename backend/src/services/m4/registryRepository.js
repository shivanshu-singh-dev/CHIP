export function createRegistryRepository(pool) {
  function assertPool() {
    if (!pool) {
      const err = new Error('PostgreSQL is not configured.');
      err.status = 503;
      err.code = 'DB_NOT_CONFIGURED';
      throw err;
    }
  }

  return {
    async createAuthSession({ txnId, authMethod, redirectUrl, redirectExpiresAt, status = 'initiated' }) {
      assertPool();
      const res = await pool.query(
        `INSERT INTO hpr_auth_sessions (txn_id, auth_method, redirect_url, redirect_expires_at, status)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (txn_id) DO UPDATE SET
           redirect_url = COALESCE(EXCLUDED.redirect_url, hpr_auth_sessions.redirect_url),
           redirect_expires_at = COALESCE(EXCLUDED.redirect_expires_at, hpr_auth_sessions.redirect_expires_at),
           status = EXCLUDED.status,
           updated_at = NOW()
         RETURNING id, txn_id, auth_method, redirect_url, redirect_expires_at, aadhaar_authenticated,
                   hpr_id_number, hpr_id, role_selected, status, error_code, error_message, created_at`,
        [txnId, authMethod, redirectUrl || null, redirectExpiresAt || null, status]
      );
      return res.rows[0];
    },

    async getAuthSessionByTxnId(txnId) {
      assertPool();
      const res = await pool.query(
        `SELECT id, txn_id, auth_method, redirect_url, redirect_expires_at, aadhaar_authenticated,
                hpr_id_number, hpr_id, role_selected, status, error_code, error_message,
                hpr_token, created_at, updated_at
         FROM hpr_auth_sessions WHERE txn_id = $1`,
        [txnId]
      );
      return res.rows[0] || null;
    },

    async getAuthSessionById(id) {
      assertPool();
      const res = await pool.query(
        `SELECT id, txn_id, auth_method, redirect_url, redirect_expires_at, aadhaar_authenticated,
                hpr_id_number, hpr_id, role_selected, status, error_code, error_message,
                hpr_token, created_at, updated_at
         FROM hpr_auth_sessions WHERE id = $1`,
        [id]
      );
      return res.rows[0] || null;
    },

    async updateAuthSession({
      txnId,
      aadhaarAuthenticated,
      hprIdNumber,
      hprId,
      hprToken,
      roleSelected,
      status,
      errorCode,
      errorMessage
    }) {
      assertPool();
      const res = await pool.query(
        `UPDATE hpr_auth_sessions
         SET aadhaar_authenticated = COALESCE($2, aadhaar_authenticated),
             hpr_id_number = COALESCE($3, hpr_id_number),
             hpr_id = COALESCE($4, hpr_id),
             hpr_token = COALESCE($5, hpr_token),
             role_selected = COALESCE($6, role_selected),
             status = COALESCE($7, status),
             error_code = COALESCE($8, error_code),
             error_message = COALESCE($9, error_message),
             updated_at = NOW()
         WHERE txn_id = $1
         RETURNING id, txn_id, auth_method, redirect_url, redirect_expires_at, aadhaar_authenticated,
                   hpr_id_number, hpr_id, role_selected, status, error_code, error_message,
                   (hpr_token IS NOT NULL) AS has_hpr_token, updated_at`,
        [
          txnId,
          aadhaarAuthenticated ?? null,
          hprIdNumber || null,
          hprId || null,
          hprToken || null,
          roleSelected || null,
          status || null,
          errorCode || null,
          errorMessage || null
        ]
      );
      return res.rows[0] || null;
    },

    async listAuthSessions() {
      assertPool();
      const res = await pool.query(
        `SELECT id, txn_id, auth_method, redirect_url, redirect_expires_at, aadhaar_authenticated,
                hpr_id_number, hpr_id, role_selected, status, error_code, error_message,
                (hpr_token IS NOT NULL) AS has_hpr_token, created_at
         FROM hpr_auth_sessions
         ORDER BY created_at DESC
         LIMIT 25`
      );
      return res.rows;
    },

    async upsertProfessional({
      hprIdNumber,
      hprId,
      fullName,
      categoryCode,
      subCategoryCode,
      systemOfMedicine,
      councilCode,
      registrationNumber,
      registrationStatus = 'submitted',
      rawProfile
    }) {
      assertPool();
      const res = await pool.query(
        `INSERT INTO hpr_professionals (
          hpr_id_number, hpr_id, full_name, category_code, sub_category_code,
          system_of_medicine, council_code, registration_number, registration_status, raw_profile
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
        ON CONFLICT (hpr_id_number) DO UPDATE SET
          hpr_id = COALESCE(EXCLUDED.hpr_id, hpr_professionals.hpr_id),
          full_name = EXCLUDED.full_name,
          category_code = EXCLUDED.category_code,
          sub_category_code = COALESCE(EXCLUDED.sub_category_code, hpr_professionals.sub_category_code),
          system_of_medicine = COALESCE(EXCLUDED.system_of_medicine, hpr_professionals.system_of_medicine),
          council_code = COALESCE(EXCLUDED.council_code, hpr_professionals.council_code),
          registration_number = COALESCE(EXCLUDED.registration_number, hpr_professionals.registration_number),
          registration_status = EXCLUDED.registration_status,
          raw_profile = EXCLUDED.raw_profile,
          updated_at = NOW()
        RETURNING *`,
        [
          hprIdNumber,
          hprId || null,
          fullName,
          categoryCode,
          subCategoryCode || null,
          systemOfMedicine || null,
          councilCode || null,
          registrationNumber || null,
          registrationStatus,
          JSON.stringify(rawProfile || {})
        ]
      );
      return res.rows[0];
    },

    async getProfessionalByHpid(hprIdNumber) {
      assertPool();
      const res = await pool.query(`SELECT * FROM hpr_professionals WHERE hpr_id_number = $1`, [hprIdNumber]);
      return res.rows[0] || null;
    },

    async listProfessionals() {
      assertPool();
      const res = await pool.query(`SELECT * FROM hpr_professionals ORDER BY created_at DESC LIMIT 50`);
      return res.rows;
    },

    async upsertFacility({
      trackingId,
      facilityId,
      facilityName,
      ownershipCode,
      systemOfMedicine,
      facilityType,
      stateLgdCode,
      districtLgdCode,
      subDistrictLgdCode,
      addressLine1,
      pincode,
      status = 'draft',
      rawFacility
    }) {
      assertPool();
      if (trackingId) {
        const res = await pool.query(
          `INSERT INTO hfr_facilities (
            tracking_id, facility_id, facility_name, ownership_code, system_of_medicine,
            facility_type, state_lgd_code, district_lgd_code, sub_district_lgd_code,
            address_line1, pincode, status, raw_facility
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)
          ON CONFLICT (tracking_id) DO UPDATE SET
            facility_id = COALESCE(EXCLUDED.facility_id, hfr_facilities.facility_id),
            facility_name = COALESCE(EXCLUDED.facility_name, hfr_facilities.facility_name),
            ownership_code = COALESCE(EXCLUDED.ownership_code, hfr_facilities.ownership_code),
            system_of_medicine = COALESCE(EXCLUDED.system_of_medicine, hfr_facilities.system_of_medicine),
            facility_type = COALESCE(EXCLUDED.facility_type, hfr_facilities.facility_type),
            state_lgd_code = COALESCE(EXCLUDED.state_lgd_code, hfr_facilities.state_lgd_code),
            district_lgd_code = COALESCE(EXCLUDED.district_lgd_code, hfr_facilities.district_lgd_code),
            sub_district_lgd_code = COALESCE(EXCLUDED.sub_district_lgd_code, hfr_facilities.sub_district_lgd_code),
            address_line1 = COALESCE(EXCLUDED.address_line1, hfr_facilities.address_line1),
            pincode = COALESCE(EXCLUDED.pincode, hfr_facilities.pincode),
            status = EXCLUDED.status,
            raw_facility = EXCLUDED.raw_facility,
            updated_at = NOW()
          RETURNING *`,
          [
            trackingId,
            facilityId || null,
            facilityName,
            ownershipCode || null,
            systemOfMedicine || null,
            facilityType || null,
            stateLgdCode || null,
            districtLgdCode || null,
            subDistrictLgdCode || null,
            addressLine1 || null,
            pincode || null,
            status,
            JSON.stringify(rawFacility || {})
          ]
        );
        return res.rows[0];
      }

      const res = await pool.query(
        `INSERT INTO hfr_facilities (
          facility_id, facility_name, ownership_code, system_of_medicine,
          facility_type, state_lgd_code, district_lgd_code, sub_district_lgd_code,
          address_line1, pincode, status, raw_facility
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)
        ON CONFLICT (facility_id) DO UPDATE SET
          facility_name = EXCLUDED.facility_name,
          status = EXCLUDED.status,
          raw_facility = EXCLUDED.raw_facility,
          updated_at = NOW()
        RETURNING *`,
        [
          facilityId,
          facilityName,
          ownershipCode || null,
          systemOfMedicine || null,
          facilityType || null,
          stateLgdCode || null,
          districtLgdCode || null,
          subDistrictLgdCode || null,
          addressLine1 || null,
          pincode || null,
          status,
          JSON.stringify(rawFacility || {})
        ]
      );
      return res.rows[0];
    },

    async getFacilityByTrackingId(trackingId) {
      assertPool();
      const res = await pool.query(`SELECT * FROM hfr_facilities WHERE tracking_id = $1`, [trackingId]);
      return res.rows[0] || null;
    },

    async getFacilityById(facilityId) {
      assertPool();
      const res = await pool.query(`SELECT * FROM hfr_facilities WHERE facility_id = $1`, [facilityId]);
      return res.rows[0] || null;
    },

    async listFacilities() {
      assertPool();
      const res = await pool.query(`SELECT * FROM hfr_facilities ORDER BY created_at DESC LIMIT 50`);
      return res.rows;
    },

    async linkProfessionalToFacility({ hprIdNumber, facilityId, roleAtFacility = 'Practitioner' }) {
      assertPool();
      const res = await pool.query(
        `INSERT INTO professional_facility_links (hpr_id_number, facility_id, role_at_facility, status)
         VALUES ($1, $2, $3, 'active')
         ON CONFLICT (hpr_id_number, facility_id) DO UPDATE SET
           role_at_facility = EXCLUDED.role_at_facility,
           status = 'active'
         RETURNING *`,
        [hprIdNumber, facilityId, roleAtFacility]
      );
      return res.rows[0];
    },

    async listProfessionalFacilityLinks() {
      assertPool();
      const res = await pool.query(
        `SELECT pfl.*, p.full_name AS professional_name, f.facility_name
         FROM professional_facility_links pfl
         JOIN hpr_professionals p ON p.hpr_id_number = pfl.hpr_id_number
         JOIN hfr_facilities f ON f.facility_id = pfl.facility_id
         ORDER BY pfl.created_at DESC
         LIMIT 50`
      );
      return res.rows;
    },

    async upsertFacilityBridgeLink({ facilityId, bridgeId, hipName, serviceType, active = true, status = 'linked', errorMessage }) {
      assertPool();
      const res = await pool.query(
        `INSERT INTO facility_bridge_links (
          facility_id, bridge_id, hip_name, service_type, active, status, error_message, last_synced_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
        ON CONFLICT (facility_id, bridge_id, service_type) DO UPDATE SET
          hip_name = EXCLUDED.hip_name,
          active = EXCLUDED.active,
          status = EXCLUDED.status,
          error_message = EXCLUDED.error_message,
          last_synced_at = NOW(),
          updated_at = NOW()
        RETURNING *`,
        [facilityId, bridgeId, hipName, serviceType, Boolean(active), status, errorMessage || null]
      );
      return res.rows[0];
    },

    async listFacilityBridgeLinks() {
      assertPool();
      const res = await pool.query(
        `SELECT fbl.*, f.facility_name
         FROM facility_bridge_links fbl
         JOIN hfr_facilities f ON f.facility_id = fbl.facility_id
         ORDER BY fbl.created_at DESC
         LIMIT 50`
      );
      return res.rows;
    }
  };
}
