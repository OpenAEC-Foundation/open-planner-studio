!include LogicLib.nsh
!include WinMessages.nsh
!include WordFunc.nsh

!macro OPS_CLI_PATH_READ
  ClearErrors
  ReadRegStr $R0 HKCU "Environment" "Path"
  StrLen $R2 $R0
  StrLen $R3 $INSTDIR
  IntOp $R2 $R2 + $R3
  IntOp $R2 $R2 + 4
  ${WordReplace} ";$R0;" ";$INSTDIR;" ";" "+" $R1
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro OPS_CLI_PATH_READ
  ${If} $R2 < ${NSIS_MAX_STRLEN}
  ${AndIf} $R1 == ";$R0;"
    ${If} $R0 == ""
      StrCpy $R0 "$INSTDIR"
    ${Else}
      StrCpy $R0 "$R0;$INSTDIR"
    ${EndIf}
    WriteRegExpandStr HKCU "Environment" "Path" "$R0"
    SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=500
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    !insertmacro OPS_CLI_PATH_READ
    ${If} $R2 < ${NSIS_MAX_STRLEN}
    ${AndIf} $R1 != ";$R0;"
      StrCpy $R1 $R1 "" 1
      StrCpy $R1 $R1 -1
      ${If} $R1 == ""
        DeleteRegValue HKCU "Environment" "Path"
      ${Else}
        WriteRegExpandStr HKCU "Environment" "Path" "$R1"
      ${EndIf}
      SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=500
    ${EndIf}
  ${EndIf}
!macroend
