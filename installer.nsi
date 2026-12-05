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

Function .onInstSuccess
  IfSilent 0 +2
  Exec '"$INSTDIR\Shiin.exe"'
FunctionEnd

Function .onInit
  SetRegView 64
  ; fecha o Shiin (e os processos filhos) e espera os arquivos serem liberados
  StrCpy $R9 0
  loop:
    nsExec::Exec 'taskkill /F /T /IM Shiin.exe'
    Sleep 1500
    nsExec::ExecToStack 'cmd /c tasklist /FI "IMAGENAME eq Shiin.exe" | find /I "Shiin.exe"'
    Pop $0
    StrCmp $0 "0" 0 done
    IntOp $R9 $R9 + 1
    IntCmp $R9 10 done loop done
  done:
FunctionEnd

Section "Shiin (obrigatório)" SecMain
  SectionIn RO
  SetRegView 64
  SetOverwrite on
  ; apaga a versão antiga antes de copiar a nova (evita misturar arquivos)
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  SetOutPath "$INSTDIR"
  File /r "dist\win-unpacked\*.*"
  File "LEIA-ME.txt"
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
