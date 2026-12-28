!include LogicLib.nsh
!include WinMessages.nsh
!include WordFunc.nsh

!define OPS_CLI_KEY "Software\${MANUFACTURER}\${PRODUCTNAME} CLI"
!define OPS_CLI_OWNED "PathEntry"
!define OPS_ERROR_FILE_NOT_FOUND 2
!define OPS_RRF_RT_ANY_NOEXPAND 0x1000FFFF

!macro OPS_CLI_PATH_READ
  StrCpy $R0 ""
  StrCpy $R3 0
  System::Call 'advapi32::RegGetValueW(p -2147483647, w "Environment", w "Path", i ${OPS_RRF_RT_ANY_NOEXPAND}, p 0, p 0, *i .R7) i .R6'
  ${If} $R6 == ${OPS_ERROR_FILE_NOT_FOUND}
    StrCpy $R3 1
  ${ElseIf} $R6 == 0
    IntOp $R5 $R7 / 2
    IntOp $R4 $R5 + 2
    ${If} $R4 < ${NSIS_MAX_STRLEN}
      IntOp $R5 $R5 - 1
      ClearErrors
      ReadRegStr $R0 HKCU "Environment" "Path"
      StrLen $R2 $R0
      IntOp $R4 $R2 + 2
      ${IfNot} ${Errors}
      ${AndIf} $R2 >= $R5
      ${AndIf} $R4 < ${NSIS_MAX_STRLEN}
        StrCpy $R3 1
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro OPS_CLI_PATH_WRITE VALUE
  ${If} ${VALUE} == ""
    DeleteRegValue HKCU "Environment" "Path"
  ${Else}
    WriteRegExpandStr HKCU "Environment" "Path" "${VALUE}"
  ${EndIf}
  SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=500
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ClearErrors
  ReadRegStr $R1 HKCU "${OPS_CLI_KEY}" "${OPS_CLI_OWNED}"
  ${If} ${Errors}
    !insertmacro OPS_CLI_PATH_READ
    ${If} $R3 = 1
      StrLen $R2 $R0
      StrLen $R4 $INSTDIR
      IntOp $R2 $R2 + $R4
      IntOp $R2 $R2 + 4
      ${WordReplace} ";$R0;" ";$INSTDIR;" ";" "+" $R1
      ${If} $R2 < ${NSIS_MAX_STRLEN}
      ${AndIf} $R1 == ";$R0;"
        ${If} $R0 == ""
          StrCpy $R0 "$INSTDIR"
        ${Else}
          StrCpy $R0 "$R0;$INSTDIR"
        ${EndIf}
        WriteRegStr HKCU "${OPS_CLI_KEY}" "${OPS_CLI_OWNED}" "$INSTDIR"
        !insertmacro OPS_CLI_PATH_WRITE "$R0"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    ClearErrors
    ReadRegStr $R1 HKCU "${OPS_CLI_KEY}" "${OPS_CLI_OWNED}"
    ${IfNot} ${Errors}
      StrCpy $R8 $R1
      !insertmacro OPS_CLI_PATH_READ
      ${If} $R3 = 1
        ${WordReplace} ";$R0;" ";$R8;" ";" "+" $R1
        ${If} $R1 != ";$R0;"
          StrCpy $R1 $R1 "" 1
          StrCpy $R1 $R1 -1
          !insertmacro OPS_CLI_PATH_WRITE "$R1"
        ${EndIf}
        DeleteRegKey HKCU "${OPS_CLI_KEY}"
        DeleteRegKey /ifempty HKCU "Software\${MANUFACTURER}"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend
