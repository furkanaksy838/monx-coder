*----------------------------------------------------------------------*
* YCL_MONX_DEV: include support (proposal for the class owner)
*
* monX Coder writes programs through CHECK_SOURCE / WRITE_SOURCE (and
* YCL_MONX_HTTP's inactive save, which calls CHECK_SOURCE). Includes were
* refused (type_not_supported). With these four changes a standalone include
* (its own R3TR PROG entry, TRDIR-SUBC = 'I') goes through the same gates:
* authority, Z/Y, transport, statements, log. WRITE_SOURCE needs no change.
*
* - Includes of function groups and other objects (no R3TR PROG entry) and
*   class includes (=====) stay refused: they belong to their own object.
* - SE38 checks an include within its main program: the include's source is
*   checked inside its first master (D010INC) with SYNTAX-CHECK ... REPLACING.
*   An error in another include of that master is reported with its name.
*
* Checked against MBP/100: the class with these changes passes SAP's syntax
* check (only the existing POSIX regex warnings).
*
* SE24 > YCL_MONX_DEV > Change > Source Code-Based. Four places, marked 1-4.
* Then Check (Ctrl+F2) and Activate (Ctrl+F3).
*----------------------------------------------------------------------*


*----------------------------------------------------------------------*
* 1) PRIVATE SECTION: after   DATA mv_locked_in TYPE trkorr.
*----------------------------------------------------------------------*
    "! An include's main program: SE38 checks an include within its master program (D010INC).
    DATA mv_master    TYPE progname.


*----------------------------------------------------------------------*
* 2) METHOD parse: the CLEAR at its start gets mv_master
*----------------------------------------------------------------------*
    CLEAR: mv_name, mv_package, mv_transport, mv_title, mv_source, mt_source, mv_sha256, mv_errors, mv_extra,
           mv_task, mv_locked_in, mv_master.


*----------------------------------------------------------------------*
* 3) METHOD check_source
*    a) the program type check also allows 'I':
*----------------------------------------------------------------------*
      IF ls_dir-subc <> '1' AND ls_dir-subc <> 'M' AND ls_dir-subc <> 'S' AND ls_dir-subc <> 'I'.
        add_error( iv_code = 'type_not_supported'
                   iv_message = |Program type { ls_dir-subc } is not supported yet (executable, module pool, subroutine pool, include).| ).
      ENDIF.

*----------------------------------------------------------------------*
*    b) right after
*         SELECT SINGLE devclass FROM tadir INTO @mv_package
*           WHERE pgmid = 'R3TR' AND object = 'PROG' AND obj_name = @mv_name.
*       and before   rehash( ).
*----------------------------------------------------------------------*
      IF ls_dir-subc = 'I'.
        " Only an include that is its own repository object (R3TR PROG); includes of function groups and
        " other objects are changed through their object, and have no package of their own here
        IF mv_package IS INITIAL.
          add_error( iv_code = 'type_not_supported'
                     iv_message = 'Includes of function groups and other objects are changed through their own object.' ).
        ENDIF.
        " Checked within its main program, as SE38 does (first master that uses it)
        SELECT master FROM d010inc INTO @mv_master UP TO 1 ROWS
          WHERE include = @mv_name ORDER BY master.
        ENDSELECT.
        IF mv_master IS INITIAL.
          add_error( iv_code = 'include_without_master'
                     iv_message = |{ mv_name } is not used by any program; it cannot be syntax checked.| ).
        ELSE.
          mv_extra = |{ mv_extra },"master":"{ mv_master }"|.
        ENDIF.
      ENDIF.


*----------------------------------------------------------------------*
* 4) METHOD gate_source: replace
*        SYNTAX-CHECK FOR lt_check MESSAGE lv_message LINE lv_line WORD lv_word PROGRAM mv_name.
*    with
*----------------------------------------------------------------------*
    IF mv_master IS NOT INITIAL.
      " An include is checked within its main program; the source checked replaces the include there
      DATA lv_in TYPE progname.
      SYNTAX-CHECK FOR lt_check MESSAGE lv_message LINE lv_line WORD lv_word
        PROGRAM mv_master REPLACING mv_name INCLUDE lv_in.
      IF sy-subrc <> 0 AND lv_in IS NOT INITIAL AND lv_in <> mv_name.
        " The error is in another include of the master program, not in this source
        add_error( iv_code = 'syntax_error'
                   iv_message = |{ lv_in }, line { lv_line }: { lv_message }| ).
        RETURN.
      ENDIF.
    ELSE.
      SYNTAX-CHECK FOR lt_check MESSAGE lv_message LINE lv_line WORD lv_word PROGRAM mv_name.
    ENDIF.
