Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APPNAME "Shiin"
!ifndef VERSION
!define VERSION "1.1.0"
!endif
!define PUBLISHER "Shiin"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Shiin"

Name "${APPNAME}"
OutFile "dist\Shiin-Instalador-${VERSION}.exe"
InstallDir "$PROGRAMFILES64\Shiin"
InstallDirRegKey HKLM "Software\Shiin" "InstallDir"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
BrandingText "Shiin • Boost + Remote"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Shiin"
VIAddVersionKey "FileDescription" "Instalador do Shiin"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "LegalCopyright" "Shiin"

!define MUI_ICON "build-icon.ico"
!define MUI_UNICON "build-icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Bem-vindo ao Shiin"
!define MUI_WELCOMEPAGE_TEXT "Este assistente vai instalar o Shiin no seu computador.$\r$\n$\r$\nO Shiin otimiza o PC (limpeza, discos, registro, serviços, input lag e ping) e permite acesso remoto com transferência de arquivos, sempre com a sua permissão.$\r$\n$\r$\nClique em Avançar para continuar."
!define MUI_FINISHPAGE_RUN "$INSTDIR\Shiin.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Abrir o Shiin agora"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "LICENCA.txt"
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "PortugueseBR"

Var LogHandle
Var StageDir
Var BackupDir
Var HadPrevious

; O log é acrescentado para preservar tentativas anteriores.
Function LogLine
  Exch $0
  ClearErrors
  FileOpen $LogHandle "$TEMP\shiin-install.log" a
  IfErrors log_done
  FileSeek $LogHandle 0 END
  FileWrite $LogHandle "$0$\r$\n"
  FileClose $LogHandle
  log_done:
  Pop $0
FunctionEnd

Function .onInstSuccess
  Push "Instalacao concluida."
  Call LogLine
  IfSilent 0 +2
  Exec '"$INSTDIR\Shiin.exe"'
FunctionEnd

Function .onInit
  SetRegView 64
  Push "--- Shiin ${VERSION}: inicio ---"
  Call LogLine
FunctionEnd

Section "Shiin (obrigatório)" SecMain
  SectionIn RO
  SetRegView 64
  StrCpy $StageDir "$INSTDIR.shiin-stage"
  StrCpy $BackupDir "$INSTDIR.shiin-backup"
  StrCpy $HadPrevious 0
  Push "Destino: $INSTDIR"
  Call LogLine
  ; Preserve backups anteriores e escolha um nome livre para a versão atual.
  IfFileExists "$StageDir" fail_existing
  StrCpy $R8 0
  find_backup:
    IfFileExists "$BackupDir" 0 backup_available
    IntOp $R8 $R8 + 1
    IntCmp $R8 1000 fail_existing 0 fail_existing
    StrCpy $BackupDir "$INSTDIR.shiin-backup.$R8"
    Goto find_backup
  backup_available:

  ; Esperar ate que todos os processos fechem; falha ou tempo esgotado aborta.
  StrCpy $R9 0
  wait_process:
    nsExec::ExecToStack 'powershell.exe -NoProfile -NonInteractive -Command "try { if (@(Get-Process -Name Shiin -ErrorAction SilentlyContinue).Count -gt 0) { exit 1 }; exit 0 } catch { exit 2 }"'
    Pop $0
    Pop $1
    StrCmp $0 "0" process_closed
    StrCmp $0 "1" 0 fail_wait
    IntOp $R9 $R9 + 1
    IntCmp $R9 60 fail_wait 0 fail_wait
    Sleep 1000
    Goto wait_process
  process_closed:
  Push "Processos encerrados; preparando copia completa."
  Call LogLine

  ClearErrors
  SetOutPath "$StageDir"
  File /r "dist\win-unpacked\*.*"
  File "LEIA-ME.txt"
  IfErrors fail_stage
  IfFileExists "$StageDir\Shiin.exe" 0 fail_stage
  IfFileExists "$StageDir\resources\app.asar" 0 fail_stage
  IfFileExists "$StageDir\locales\*.*" 0 fail_stage
  ; Uma tarefa agendada ou outro usuario pode reabrir o aplicativo durante a copia.
  nsExec::ExecToStack 'powershell.exe -NoProfile -NonInteractive -Command "try { if (@(Get-Process -Name Shiin -ErrorAction SilentlyContinue).Count -gt 0) { exit 1 }; exit 0 } catch { exit 2 }"'
  Pop $0
  Pop $1
  StrCmp $0 "0" 0 fail_stage
  Push "Copia preparada; substituindo instalacao."
  Call LogLine
  ; Sair da pasta temporaria antes de renomear. As pastas ficam no mesmo volume.
  SetOutPath "$TEMP"
  IfFileExists "$INSTDIR\*.*" 0 move_new
  ClearErrors
  Rename "$INSTDIR" "$BackupDir"
  IfErrors fail_rename_old
  StrCpy $HadPrevious 1
  move_new:
  ClearErrors
  Rename "$StageDir" "$INSTDIR"
  IfErrors fail_rename_new
  Push "Nova pasta instalada; backup anterior preservado em $BackupDir."
  Call LogLine
  Goto installed

  fail_existing:
    Push "ERRO: pasta de preparacao existente ou limite de backups atingido; nada foi alterado."
    Call LogLine
    SetErrorLevel 1
    Abort
  fail_wait:
    Push "ERRO: Shiin ainda aberto ou nao foi possivel verificar processos; nada foi alterado."
    Call LogLine
    SetErrorLevel 1
    Abort
  fail_stage:
    Push "ERRO: copia incompleta; instalacao anterior preservada."
    Call LogLine
    SetOutPath "$TEMP"
    RMDir /r "$StageDir"
    SetErrorLevel 1
    Abort
  fail_rename_old:
    Push "ERRO: nao foi possivel reservar instalacao antiga; preservada."
    Call LogLine
    RMDir /r "$StageDir"
    SetErrorLevel 1
    Abort
  fail_rename_new:
    Push "ERRO: nao foi possivel ativar nova instalacao; tentando restaurar backup."
    Call LogLine
    StrCmp $HadPrevious 1 0 restore_done
    ClearErrors
    Rename "$BackupDir" "$INSTDIR"
    IfErrors restore_failed
    Push "Backup restaurado."
    Call LogLine
    Goto restore_done
  restore_failed:
    Push "ERRO CRITICO: restaure manualmente a pasta .shiin-backup."
    Call LogLine
  restore_done:
    SetErrorLevel 1
    Abort
  installed:
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Desinstalar.exe"

  CreateDirectory "$SMPROGRAMS\Shiin"
  CreateShortCut "$SMPROGRAMS\Shiin\Shiin.lnk" "$INSTDIR\Shiin.exe" "" "$INSTDIR\Shiin.exe" 0
  CreateShortCut "$SMPROGRAMS\Shiin\Desinstalar Shiin.lnk" "$INSTDIR\Desinstalar.exe"

  ; liberar no Firewall para o acesso remoto
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Shiin"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Shiin" dir=in action=allow program="$INSTDIR\Shiin.exe" enable=yes profile=any'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Shiin" dir=out action=allow program="$INSTDIR\Shiin.exe" enable=yes profile=any'

  WriteRegStr HKLM "Software\Shiin" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "${UNINSTKEY}" "DisplayName" "Shiin"
  WriteRegStr HKLM "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINSTKEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKLM "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\Shiin.exe"
  WriteRegStr HKLM "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Desinstalar.exe"'
  WriteRegDWORD HKLM "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINSTKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKLM "${UNINSTKEY}" "EstimatedSize" "$0"
SectionEnd

Section "Atalho na Área de Trabalho" SecDesk
  SetShellVarContext all
  CreateShortCut "$DESKTOP\Shiin.lnk" "$INSTDIR\Shiin.exe" "" "$INSTDIR\Shiin.exe" 0
SectionEnd

Section /o "Iniciar com o Windows (para acessar de longe)" SecAuto
  SetRegView 64
  DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "Shiin"
  nsExec::Exec 'schtasks /Create /F /TN "Shiin" /SC ONLOGON /RL HIGHEST /TR "\"$INSTDIR\Shiin.exe\" --minimizado"'
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMain} "Os arquivos do programa."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesk} "Cria um ícone do Shiin na Área de Trabalho."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecAuto} "Abre o Shiin escondido na bandeja quando o Windows liga, para você acessar o PC de qualquer lugar."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
  SetRegView 64
  nsExec::Exec 'taskkill /F /IM Shiin.exe'
  Sleep 1500
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Shiin"'
  SetShellVarContext all
  Delete "$DESKTOP\Shiin.lnk"
  RMDir /r "$SMPROGRAMS\Shiin"
  DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "Shiin"
  nsExec::Exec 'schtasks /Delete /F /TN "Shiin"'
  DeleteRegKey HKLM "${UNINSTKEY}"
  DeleteRegKey HKLM "Software\Shiin"
  RMDir /r "$INSTDIR"
SectionEnd
