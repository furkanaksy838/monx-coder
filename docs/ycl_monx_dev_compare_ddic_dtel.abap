*----------------------------------------------------------------------*
* YCL_MONX_DEV->COMPARE_DDIC, WHEN 'DTEL' branch (replacement)
*
* Before: an existing data element never changed its domain, so a
* built-in typed data element could not get a domain (SE11 allows it).
* After: as in SE11 the data element may switch between a built-in type
* and a domain, or to another domain, as long as its technical type
* stays: same data type and decimals, length not shorter. The tables that
* use it then need no conversion (SE14) and lose no data. PUT_DDIC already
* writes both forms (DOMNAME/REFKIND or DATATYPE/LENG/DECIMALS).
*
* SAP_BASIS 7.40 SP08 syntax. Replace only the lines between
*   WHEN 'DTEL'.   and   WHEN 'TABL' OR 'STRU'.
*----------------------------------------------------------------------*
      WHEN 'DTEL'.
        TYPES: BEGIN OF ty_dtel_tech,
                 datatype TYPE dd01l-datatype,
                 leng     TYPE dd01l-leng,
                 decimals TYPE dd01l-decimals,
               END OF ty_dtel_tech.
        DATA ls_tech_old TYPE ty_dtel_tech.
        DATA ls_tech_new TYPE ty_dtel_tech.
        DATA(lv_domain_new) = to_upper( ms_def-domain ).

        " Technical type today: the built-in type, or the type of the current domain
        IF ms_old-domain IS INITIAL.
          ls_tech_old = VALUE #( datatype = ms_old-datatype leng = ms_old-length decimals = ms_old-decimals ).
        ELSE.
          SELECT SINGLE datatype, leng, decimals FROM dd01l INTO @ls_tech_old
            WHERE domname = @ms_old-domain AND as4local = 'A' AND as4vers = '0000'.
        ENDIF.

        " Technical type after the change: the new built-in type, or the type of the new domain
        IF lv_domain_new IS INITIAL.
          ls_tech_new = VALUE #( datatype = to_upper( ms_def-datatype ) leng = ms_def-length decimals = ms_def-decimals ).
        ELSE.
          SELECT SINGLE datatype, leng, decimals FROM dd01l INTO @ls_tech_new
            WHERE domname = @lv_domain_new AND as4local = 'A' AND as4vers = '0000'.
          IF sy-subrc <> 0.
            add_error( iv_code = 'unknown_domain' iv_message = |Domain { lv_domain_new } does not exist or is not active.| ).
            RETURN.
          ENDIF.
        ENDIF.

        IF ls_tech_new-datatype <> ls_tech_old-datatype OR ls_tech_new-decimals <> ls_tech_old-decimals.
          add_error( iv_code = 'incompatible_change'
                     iv_message = |The technical type would change ({ ls_tech_old-datatype } { ls_tech_old-leng } -> { ls_tech_new-datatype } { ls_tech_new-leng }); tables using the data element need a conversion (SE11/SE14).| ).
        ELSEIF ls_tech_new-leng < ls_tech_old-leng.
          add_error( iv_code = 'incompatible_change'
                     iv_message = |The length can only grow ({ ls_tech_old-leng } -> { ls_tech_new-leng }).| ).
        ENDIF.
