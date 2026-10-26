*----------------------------------------------------------------------*
* YCL_MONX_DEV: reference-typed data elements (TYPE REF TO ...)
*
* Today PUT_DDIC writes a data element either with a domain (REFKIND 'D')
* or with a built-in type. SE11's "Reference Type" (Referenced Type and
* Reference to built-in type) cannot be written. This patch adds it.
*
* DD04L values, read from MBP-100 (DD04L, AS4LOCAL = 'A'):
*   REFKIND  = 'R'                 for every reference
*   DATATYPE = 'REF', LENG = 0
*   REFTYPE  = 'C' class           DOMNAME = class name      (PPFDCODEOR)
*              'I' interface       DOMNAME = interface name  (PPFDMECUOR)
*              'S' structure       DOMNAME = structure name  (WDR_RG_R_COMPONENT)
*              'L' table type      DOMNAME = table type      (PT_550ADZ_REF)
*              'E' data element    DOMNAME = data element    (WER_REF_TO_SUB_ID)
*              'B' built-in type   DOMNAME = STRG, RSTR, ... (BSP_STRING)
* To confirm before activating (teyit): a reference to a built-in type
* WITH a length (e.g. REF TO CHAR 10) keeps the length in LENG; only
* STRG/RSTR examples (LENG 0) were seen on MBP-100.
*
* The monX Coder screen sends this JSON for a reference type:
*   "reference": { "type": "C", "name": "ZCL_..." }                  (C/I/S/L/E)
*   "reference": { "type": "B", "datatype": "STRG", "length": 0, "decimals": 0 }
* Once this patch is active, set REFERENCE_WRITE_SUPPORTED = true in
* src/DdicView.tsx.
*----------------------------------------------------------------------*

*----------------------------------------------------------------------*
* 1) Types (private section): add TY_REFERENCE and a field in TY_DEF
*----------------------------------------------------------------------*
    TYPES: BEGIN OF ty_reference,
             type     TYPE string,   " C, I, S, L, E or B (DD04L-REFTYPE)
             name     TYPE string,   " referenced object (not for B)
             datatype TYPE string,   " built-in type (only for B)
             length   TYPE i,
             decimals TYPE i,
           END OF ty_reference.
*   ... in TY_DEF, after "labels TYPE ty_labels,":
             reference      TYPE ty_reference,

*----------------------------------------------------------------------*
* 2) CHECK_DDIC_DEF, WHEN 'DTEL': replace the first IF with this block
*----------------------------------------------------------------------*
      WHEN 'DTEL'.
        DATA(lv_ref_type) = to_upper( ms_def-reference-type ).
        IF lv_ref_type IS NOT INITIAL.
          IF ms_def-domain IS NOT INITIAL.
            add_error( iv_code = 'invalid_definition' iv_message = 'A data element has a domain or a reference type, not both.' ).
          ENDIF.
          DATA(lv_ref_name) = to_upper( ms_def-reference-name ).
          CASE lv_ref_type.
            WHEN 'C' OR 'I'.
              SELECT SINGLE clsname FROM seoclass INTO @DATA(lv_cls) WHERE clsname = @lv_ref_name.
            WHEN 'S'.
              SELECT SINGLE tabname FROM dd02l INTO @DATA(lv_tab) WHERE tabname = @lv_ref_name AND as4local = 'A'.
            WHEN 'L'.
              SELECT SINGLE typename FROM dd40l INTO @DATA(lv_ttyp) WHERE typename = @lv_ref_name AND as4local = 'A'.
            WHEN 'E'.
              SELECT SINGLE rollname FROM dd04l INTO @DATA(lv_roll) WHERE rollname = @lv_ref_name AND as4local = 'A'.
            WHEN 'B'.
              IF ms_def-reference-datatype IS INITIAL.
                add_error( iv_code = 'invalid_definition' iv_message = 'A reference to a built-in type needs the type.' ).
              ENDIF.
            WHEN OTHERS.
              add_error( iv_code = 'invalid_definition' iv_message = |Unknown reference type { lv_ref_type } (C, I, S, L, E or B).| ).
          ENDCASE.
          IF lv_ref_type <> 'B' AND sy-subrc <> 0.
            add_error( iv_code = 'unknown_reference' iv_message = |{ lv_ref_name } does not exist or is not active.| ).
          ENDIF.
        ELSEIF ms_def-domain IS INITIAL AND ( ms_def-datatype IS INITIAL OR ms_def-length <= 0 ).
          add_error( iv_code = 'invalid_definition' iv_message = 'A data element needs a domain, a reference type, or a datatype and length.' ).
        ENDIF.
*       (the existing "IF ms_def-domain IS NOT INITIAL." domain check stays as it is)

*----------------------------------------------------------------------*
* 3) PUT_DDIC, WHEN 'DTEL': replace "IF ms_def-domain IS NOT INITIAL. ... ENDIF."
*----------------------------------------------------------------------*
        IF ms_def-reference-type IS NOT INITIAL.
          ls_dd04v-refkind  = 'R'.
          ls_dd04v-reftype  = to_upper( ms_def-reference-type ).
          ls_dd04v-datatype = 'REF'.
          IF ls_dd04v-reftype = 'B'.
            ls_dd04v-domname  = to_upper( ms_def-reference-datatype ).
            ls_dd04v-leng     = ms_def-reference-length.
            ls_dd04v-decimals = ms_def-reference-decimals.
          ELSE.
            ls_dd04v-domname = to_upper( ms_def-reference-name ).
          ENDIF.
        ELSEIF ms_def-domain IS NOT INITIAL.
          ls_dd04v-domname = to_upper( ms_def-domain ).
          ls_dd04v-refkind = 'D'.
        ELSE.
          ls_dd04v-datatype = to_upper( ms_def-datatype ).
          ls_dd04v-leng     = ms_def-length.
          ls_dd04v-decimals = ms_def-decimals.
        ENDIF.

*----------------------------------------------------------------------*
* 4) GET_DDIC, WHEN 'DTEL': after "ms_old = VALUE #( ... )." add
*----------------------------------------------------------------------*
          IF ls_dd04v-refkind = 'R'.
            CLEAR: ms_old-domain, ms_old-datatype, ms_old-length, ms_old-decimals.
            ms_old-reference = COND #(
              WHEN ls_dd04v-reftype = 'B'
              THEN VALUE #( type = 'B' datatype = ls_dd04v-domname length = ls_dd04v-leng decimals = ls_dd04v-decimals )
              ELSE VALUE #( type = ls_dd04v-reftype name = ls_dd04v-domname ) ).
          ENDIF.

*----------------------------------------------------------------------*
* 5) COMPARE_DDIC, WHEN 'DTEL' (with docs/ycl_monx_dev_compare_ddic_dtel.abap):
*    a reference is technically a REF field. Elementary <-> reference is a
*    type change and stays refused; reference -> another reference is not.
*    Insert at the start of the "technical type today/after" part:
*----------------------------------------------------------------------*
        IF ms_old-reference-type IS NOT INITIAL OR ms_def-reference-type IS NOT INITIAL.
          IF ( ms_old-reference-type IS INITIAL ) <> ( ms_def-reference-type IS INITIAL ).
            add_error( iv_code = 'incompatible_change'
                       iv_message = 'Elementary type and reference type are not switched here (SE11).' ).
          ENDIF.
          RETURN.
        ENDIF.
