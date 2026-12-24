; The native Windows 11 ARM64 SDK uses the same x64 setup engine as x64.
Target amd64-unicode
Unicode true
RequestExecutionLevel user
ManifestDPIAware true
ManifestSupportedOS all
SetCompressor /SOLID lzma
SetCompressorDictSize 8
SetDatablockOptimize on
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\JaliumSDK"
!define PRODUCT "Jalium SDK ${VERSION} ${EDITION} (${ARCH})"
!define ROOT "$LOCALAPPDATA\Programs\Jalium\SDK"
Name "${PRODUCT}"
OutFile "${OUTPUT}"
InstallDir "${ROOT}"
BrandingText "Jalium Language"
VIProductVersion "0.9.0.1"
VIAddVersionKey "ProductName" "Jalium SDK"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "${PRODUCT} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Jalium Language contributors"
!define MUI_ICON "jalium.ico"
!define MUI_UNICON "jalium.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "banner.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP_STRETCH "FitControl"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "$(Heading)"
!define MUI_WELCOMEPAGE_TEXT "$(Intro)"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "$(Ready)"
!define MUI_FINISHPAGE_TEXT "$(NextStep)"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

LangString Heading ${LANG_ENGLISH} "Install Jalium SDK"
LangString Heading ${LANG_SIMPCHINESE} "安装 Jalium SDK"
LangString Intro ${LANG_ENGLISH} "${VERSION}  ·  ${EDITION}  ·  ${ARCH}$\r$\n$\r$\nInstall the Jalium compiler, command line tools and standard libraries for your account. Setup adds the SDK to your PATH.$\r$\n$\r$\n$INSTDIR"
LangString Intro ${LANG_SIMPCHINESE} "${VERSION}  ·  ${EDITION}  ·  ${ARCH}$\r$\n$\r$\n为当前用户安装 Jalium 编译器、命令行工具和标准库，并将 SDK 加入用户 PATH。$\r$\n$\r$\n$INSTDIR"
LangString Ready ${LANG_ENGLISH} "Jalium SDK is installed"
LangString Ready ${LANG_SIMPCHINESE} "Jalium SDK 安装完成"
LangString NextStep ${LANG_ENGLISH} "Open a new terminal and run$\r$\n$\r$\njal --version$\r$\n$\r$\nTo see the available commands, run$\r$\n$\r$\njal --help"
LangString NextStep ${LANG_SIMPCHINESE} "打开新的终端，运行以下命令确认版本。$\r$\n$\r$\njal --version$\r$\n$\r$\n查看可用命令请运行$\r$\n$\r$\njal --help"
LangString WrongCPU ${LANG_ENGLISH} "This SDK requires Windows on ARM64. Download the x64 installer for this PC."
LangString WrongCPU ${LANG_SIMPCHINESE} "此安装包需要 ARM64 版 Windows。请下载 x64 安装包。"
LangString Failed ${LANG_ENGLISH} "Unable to update Jalium SDK. Close running Jalium tools and check write access to the installation directory and your user PATH."
LangString Failed ${LANG_SIMPCHINESE} "无法更新 Jalium SDK。请先关闭运行中的 Jalium 工具，检查安装目录和用户 PATH 的写入权限后再试。"
LangString Conflict ${LANG_ENGLISH} "Setup found an unrecognized installation in $INSTDIR. Move it to a safe location before retrying."
LangString Conflict ${LANG_SIMPCHINESE} "$INSTDIR 中已有无法识别的文件。请先将它们移到安全的位置再试。"

Var Stage
Var Previous

; Limit replacement and uninstallation to files shipped with this SDK.
!macro files operation
    !insertmacro ${operation} "bin\jal.exe"
    !insertmacro ${operation} "bin\jalc.exe"
    !insertmacro ${operation} "stdlib\Std.jalpkg"
    !insertmacro ${operation} "stdlib\Std.UI.jalpkg"
    !insertmacro ${operation} "stdlib\Publish.jalpack"
    !insertmacro ${operation} "stdlib\UNICODE-LICENSE.txt"
    !insertmacro ${operation} "SDK.json"
    !insertmacro ${operation} "LICENSES.txt"
    !insertmacro ${operation} "README.md"
    !insertmacro ${operation} "SHA256SUMS"
    !insertmacro ${operation} "uninstall.exe"
!macroend
!macro check name
    IfFileExists "$INSTDIR\${name}" conflict
!macroend
Function .onInit
    SetRegView 64
    StrCpy $INSTDIR "${ROOT}"
!if "${ARCH}" == "arm64"
    ${IfNot} ${IsNativeARM64}
        MessageBox MB_OK|MB_ICONSTOP "$(WrongCPU)" /SD IDOK
        SetErrorLevel 1633
        Abort
    ${EndIf}
!endif
    ReadRegStr $Previous HKCU "${REGKEY}" "InstallLocation"
    ${If} $Previous != $INSTDIR
        StrCmp $Previous "" 0 conflict
        !insertmacro files check
    ${EndIf}
    Return
conflict:
    MessageBox MB_OK|MB_ICONSTOP "$(Conflict)" /SD IDOK
    SetErrorLevel 1
    Abort
FunctionEnd
!macro swap name
    ${If} ${FileExists} "$INSTDIR\${name}"
        Rename "$INSTDIR\${name}" "$Stage\old\${name}"
        IfErrors rollback
    ${EndIf}
    Rename "$Stage\${name}" "$INSTDIR\${name}"
    IfErrors rollback
!macroend
!macro restore name
    ${IfNot} ${FileExists} "$Stage\${name}"
        Delete "$INSTDIR\${name}"
    ${EndIf}
    ${If} ${FileExists} "$Stage\old\${name}"
        Rename "$Stage\old\${name}" "$INSTDIR\${name}"
    ${EndIf}
!macroend
!macro remove name
    ${If} ${FileExists} "$INSTDIR\${name}"
        Rename "$INSTDIR\${name}" "$Stage\${name}"
        IfErrors rollback
    ${EndIf}
!macroend
!macro undoRemoval name
    ${If} ${FileExists} "$Stage\${name}"
        Rename "$Stage\${name}" "$INSTDIR\${name}"
    ${EndIf}
!macroend

Section "Jalium SDK" Main
    InitPluginsDir
    File "/oname=$PLUGINSDIR\path.exe" "path.exe"
    ClearErrors
    CreateDirectory "$INSTDIR"
    GetTempFileName $Stage "$INSTDIR"
    IfErrors failed
    Delete "$Stage"
    CreateDirectory "$Stage\old\bin"
    CreateDirectory "$Stage\old\stdlib"
    SetOutPath "$Stage"
    File "kit\SDK.json" "kit\LICENSES.txt" "kit\README.md" "kit\SHA256SUMS"
    SetOutPath "$Stage\bin"
    File "kit\bin\jal.exe" "kit\bin\jalc.exe"
    SetOutPath "$Stage\stdlib"
    File "kit\stdlib\Std.jalpkg" "kit\stdlib\Std.UI.jalpkg" "kit\stdlib\Publish.jalpack" "kit\stdlib\UNICODE-LICENSE.txt"
    SetOutPath "$INSTDIR"
    WriteUninstaller "$Stage\uninstall.exe"
    IfErrors clean
    nsExec::Exec '"$Stage\bin\jal.exe" sdk verify'
    Pop $0
    StrCmp $0 "0" 0 clean
    CreateDirectory "$INSTDIR\bin"
    CreateDirectory "$INSTDIR\stdlib"
    IfErrors clean
    !insertmacro files swap
    WriteRegStr HKCU "${REGKEY}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${REGKEY}" "DisplayName" "${PRODUCT}"
    WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "${REGKEY}" "Publisher" "Jalium Language"
    WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\uninstall.exe,0"
    WriteRegStr HKCU "${REGKEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
    WriteRegStr HKCU "${REGKEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
    WriteRegDWORD HKCU "${REGKEY}" "NoModify" 1
    WriteRegDWORD HKCU "${REGKEY}" "NoRepair" 1
    SectionGetSize 0 $0
    WriteRegDWORD HKCU "${REGKEY}" "EstimatedSize" $0
    IfErrors rollback
    ExecWait '"$PLUGINSDIR\path.exe" add "$INSTDIR\bin"' $0
    IfErrors rollback
    StrCmp $0 "0" 0 rollback
    RMDir /r "$Stage"
    Goto done
rollback:
    ClearErrors
    !insertmacro files restore
    IfErrors failed
    ${If} $Previous == ""
        DeleteRegKey HKCU "${REGKEY}"
    ${EndIf}
clean:
    RMDir /r "$Stage"
failed:
    SetErrorLevel 1
    MessageBox MB_OK|MB_ICONSTOP "$(Failed)" /SD IDOK
    Abort
done:
SectionEnd

Function un.onInit
    SetRegView 64
    ReadRegStr $0 HKCU "${REGKEY}" "InstallLocation"
    ${If} $INSTDIR != "${ROOT}"
    ${OrIf} $0 != $INSTDIR
        SetErrorLevel 1
        Abort
    ${EndIf}
FunctionEnd
Section "Uninstall"
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File "path.exe"
    ClearErrors
    GetTempFileName $Stage "$INSTDIR"
    IfErrors failed
    Delete "$Stage"
    CreateDirectory "$Stage\bin"
    CreateDirectory "$Stage\stdlib"
    IfErrors failed
    !insertmacro files remove
    ExecWait '"$PLUGINSDIR\path.exe" remove "$INSTDIR\bin"' $0
    IfErrors rollback
    StrCmp $0 "0" 0 rollback
    DeleteRegKey HKCU "${REGKEY}"
    RMDir /r "$Stage"
    RMDir "$INSTDIR\bin"
    RMDir "$INSTDIR\stdlib"
    RMDir "$INSTDIR"
    RMDir "$LOCALAPPDATA\Programs\Jalium"
    Goto done
rollback:
    ClearErrors
    !insertmacro files undoRemoval
    IfErrors failed
    RMDir /r "$Stage"
failed:
    SetErrorLevel 1
    MessageBox MB_OK|MB_ICONSTOP "$(Failed)" /SD IDOK
    Abort
done:
SectionEnd
