# REA storage audit

Audited REA 7.1.0 at [`b16b710`](https://github.com/morluto/rea/tree/b16b710d45ac41369ba757077062473e96c1d583). This is a source and issue audit. The tree contains 11,302 tracked blob entries totaling 154,383,255 logical bytes. Ten entries reach 1 MiB. The largest is a 3,765,717-byte release-contributions file. The five largest entries are contribution records for prior releases. Images, a video, and a translation account for the other five. These files belong to Git and are retained. This count describes one tree, without Git object history, ignored files, untracked files, or allocated disk usage.

## Tool and storage inventory

The [catalog generator](https://github.com/morluto/rea/blob/b16b710d45ac41369ba757077062473e96c1d583/scripts/lib/product-catalog.mjs) joins the canonical CLI commands, MCP tool contracts, provider operations, and agent registrations. Use the [MCP family definitions](https://github.com/morluto/rea/blob/b16b710d45ac41369ba757077062473e96c1d583/src/contracts/toolFamilies.ts), [CLI command registry](https://github.com/morluto/rea/blob/b16b710d45ac41369ba757077062473e96c1d583/src/contracts/cliCommandNames.ts), and [provider declarations](https://github.com/morluto/rea/blob/b16b710d45ac41369ba757077062473e96c1d583/src/composition/capabilityDeclarations.ts) for the exact version-pinned lists. A provider-specific store requires that provider's ownership evidence. A tool family or an installed dependency alone establishes no storage ownership.

| Surface                                                       | Tooling or owner                                                                                                               | Storage implications                                                                                                                                               |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Distribution and setup                                        | Node.js, npm/npx, Bun/bunx, Nix and Home Manager, GitHub Releases, MCP Registry and plugin marketplaces                        | Package stores, installed runtimes, registrations, skills, and rollback installations have separate owners. Use existing package and worktree inventories.         |
| Build and repository tooling                                  | TypeScript, Rolldown, Turbo, Git, Husky, lint-staged, Oxfmt, Oxlint and its typed linter, Knip, jscpd, and release-please      | Check `dist/`, generated catalogs, and narrowly selected build-cache paths. Preserve the SQLite command-lock namespace and authored source.                        |
| Testing and native builds                                     | Vitest, fast-check, Stryker, Python/pytest, Rust/Cargo, Nix, Node native add-ons, JVM and .NET build tools, and GitHub Actions | Local fixture lifetimes belong to the runner. Coverage and mutation reports can be retained diagnostic evidence. GitHub Actions cache retention remains on GitHub. |
| Docs and website                                              | VitePress, Markdown tooling, Shiki, Cloudflare/Wrangler, Pages, and translation tooling                                        | Separate generated website and documentation outputs from source assets, translation sources, and Cloudflare development state.                                    |
| Direct, enhanced, and native MCP                              | Hopper, Ghidra, IDA, Kuna, objdump, GDB, Rizin/Cutter, and native helper runtimes                                              | Separate release archives and helper caches from saved analysis databases, checkpoints, bridge state, and executable installations.                                |
| Artifact, managed, firmware, and UEFI MCP                     | In-process readers and format-specific runtimes for packages, archives, binaries, managed metadata, models, and disk images    | Input files, caller-selected extracts, analysis database exports, and saved Evidence remain retained. Private intermediates need a producer-owned receipt.         |
| Android, ADB, apktool, JVM, JEB, Flutter, Frida, and PCAP MCP | JADX, Android SDK/ADB, apktool/AAPT2, JVM/Vineflower, JEB, Flutter, Frida, and tshark                                          | Preserve provider installations, device state, caller data, captures, and provider profiles. Inventory package-managed storage through its owning tool.            |
| Browser, Electron, and JavaScript runtime MCP                 | CDP/Chromium, Playwright, Electron, V8 Inspector, and Wakaru                                                                   | Browser profiles and captures can contain credentials, cookies, and history. Keep their contents opaque.                                                           |
| Application and session MCP                                   | REA configuration, retained Evidence, analysis sessions, application exports, and desktop build hosts                          | Keep retained results and owner recovery state. A failed or oversized result can leave the only usable copy here.                                                  |

[Build and verifier scripts](https://github.com/morluto/rea/blob/b16b710d45ac41369ba757077062473e96c1d583/package.json), [CI workflows](https://github.com/morluto/rea/tree/b16b710d45ac41369ba757077062473e96c1d583/.github/workflows), [ignored paths](https://github.com/morluto/rea/blob/b16b710d45ac41369ba757077062473e96c1d583/.gitignore), [registered clients](https://github.com/morluto/rea/blob/b16b710d45ac41369ba757077062473e96c1d583/src/application/SupportedClients.ts).

## Issue and PR findings

| Evidence                                                                                                                                                                                                                                                                                                                                                                              | AgentRinse treatment                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [#997](https://github.com/morluto/rea/pull/997) moved the MCP catalog to build output. [#1086](https://github.com/morluto/rea/pull/1086) moved more catalogs and packaged skills out of Git. [#2511](https://github.com/morluto/rea/pull/2511) ignored website translation staging.                                                                                                   | Inventory only literal generated paths in a selected project. Treat packaged skills and authored skills as retained.                                              |
| [#6531](https://github.com/morluto/rea/issues/6531) tracked omitted Kuna and Hopper caches. [#19414](https://github.com/morluto/rea/pull/19414) documents REA's macOS helper cache. [#1816](https://github.com/morluto/rea/issues/1816) exposed unsafe traversal through a linked parent. [#19343](https://github.com/morluto/rea/pull/19343) proposes an upstream uninstall preview. | Observe literal default cache paths, verify ancestors and mount boundaries, and leave provider uninstall with REA. Keep custom Kuna roots and saved state opaque. |
| [#19526](https://github.com/morluto/rea/issues/19526) and [#19530](https://github.com/morluto/rea/pull/19530) cover malformed cache-root overrides.                                                                                                                                                                                                                                   | Keep discovery independent of the running shell's REA, XDG, and override settings. Accept exact caller-selected locations for retained inspection.                |
| [#4659](https://github.com/morluto/rea/issues/4659) reports a leftover Chrome profile and Playwright data after termination. [#4995](https://github.com/morluto/rea/pull/4995) proposes owner-aware upstream recovery.                                                                                                                                                                | Keep explicit roots opaque and never sweep a shared temporary directory by prefix or age. Review the provider's current lifetime evidence.                        |
| [#4227](https://github.com/morluto/rea/issues/4227), [#12722](https://github.com/morluto/rea/pull/12722), [#12725](https://github.com/morluto/rea/pull/12725), and [#12727](https://github.com/morluto/rea/pull/12727) track lifecycle contracts and owned fixture cleanup.                                                                                                           | Preserve live, unknown, and historical fixture roots. REA's test runner already verifies its own isolated temporary directory.                                    |
| [#19720](https://github.com/morluto/rea/issues/19720), [#20580](https://github.com/morluto/rea/pull/20580), [#20830](https://github.com/morluto/rea/pull/20830), [#21110](https://github.com/morluto/rea/pull/21110), and [#23971](https://github.com/morluto/rea/pull/23971) cover Turbo policy, cache pagination and identity, and portable build cache cost.                       | Scope local checks to known cache subtrees. Keep remote cache retention with the GitHub Actions owner.                                                            |
| [#24036](https://github.com/morluto/rea/issues/24036) and [#24040](https://github.com/morluto/rea/pull/24040) concern CI test evidence in linked worktrees.                                                                                                                                                                                                                           | Measure each checkout only when selected. Inspect durable Git object stores and native worktree registrations through the existing Git commands.                  |
| [#19207](https://github.com/morluto/rea/pull/19207), [#13287](https://github.com/morluto/rea/issues/13287), [#13457](https://github.com/morluto/rea/pull/13457), and [#20739](https://github.com/morluto/rea/pull/20739) distinguish retained Evidence, saved checkpoints, and unsaved edits from scratch.                                                                            | Keep Evidence stores and workspace recovery state opaque. A successful byte count supplies no authorization to remove an analysis result.                         |
| [#14276](https://github.com/morluto/rea/issues/14276), [#16518](https://github.com/morluto/rea/issues/16518), and [#8545](https://github.com/morluto/rea/issues/8545) cover large inventories and expanded input budgets.                                                                                                                                                             | Use bounded filesystem metadata scans. Keep target contents and archive expansion with the original owner.                                                        |

## Implementation slices

1. Report REA's known user-scope data and provider paths with explicit per-rule selection.
2. Add checkout-specific inventory for literal generated outputs. Measurement must stay within the selected root and shared entry budget.
3. Add separate checkout rules for the Turbo artifact cache and portable CI build cache. Keep command locks out of these trees.
4. Add separate rules for website and test outputs with producer-specific boundaries.
5. Add exact-location retained rules for temporary provider state and caller-owned Evidence.
6. Refactor selection and reporting once the catalog demonstrates the common behavior, then release through the standard AgentRinse pipeline.

The first release should contain read-only inventory. Native recovery, verified live ownership, and transaction tests are prerequisites for any later cleanup action. [REA uninstall behavior](https://github.com/morluto/rea/blob/b16b710d45ac41369ba757077062473e96c1d583/docs/getting-started/installation.md#diagnose-update-and-remove), [REA fixture ownership](https://github.com/morluto/rea/blob/b16b710d45ac41369ba757077062473e96c1d583/CONTRIBUTING.md#temporary-files-and-diagnostics).

## Generated tool list

The [REA documentation build](https://github.com/morluto/rea/actions/runs/51747147555) generated the version 7.1.0 catalog from [`5f9186e`](https://github.com/morluto/rea/tree/5f9186eb935261ebac15d23cb5711f284b092ec6). It lists 295 MCP tools in 20 families, 237 primary CLI commands, 104 providers, and 45 client registrations. The catalog reflects declared capabilities. A running REA server can expose a narrower family selection.

<details>
<summary>MCP tools by family</summary>

### direct (43)

`address_name`, `address_to_file_offset`, `annotate_native_function`, `comment`, `current_address`, `current_document`, `current_procedure`, `define_native_data_types`, `goto_address`, `inline_comment`, `inspect_native_data_type`, `inspect_native_instruction`, `inspect_native_load_image`, `list_bookmarks`, `list_documents`, `list_names`, `list_procedures`, `list_segments`, `list_strings`, `next_address`, `prev_address`, `procedure_address`, `procedure_assembly`, `procedure_callees`, `procedure_callers`, `procedure_info`, `procedure_pseudo_code`, `procedure_references`, `read_bytes`, `read_function_instructions`, `resolve_containing_procedure`, `resolve_native_call_targets`, `search_bytes`, `search_instructions`, `search_procedures`, `search_strings`, `set_address_name`, `set_addresses_names`, `set_bookmark`, `set_comment`, `set_inline_comment`, `unset_bookmark`, `xrefs`

### enhanced (16)

`analyze_function`, `analyze_swift_types`, `batch_decompile`, `binary_overview`, `decompile_all`, `find_xrefs_to_name`, `get_call_graph`, `get_objc_classes`, `get_objc_protocols`, `inspect_native_api`, `inspect_native_dispatch_metadata`, `inspect_procedure_hardware_instructions`, `trace_call_path`, `trace_feature`, `trace_native_ui_action`, `trace_native_values`

### native (51)

`capture_native_ui_scenario`, `close_gdb_session`, `close_rizin_debug_session`, `cutter_command`, `demangle_swift`, `execute_rizin_command`, `gdb_console`, `gdb_session_status`, `identify_native_toolchain`, `inspect_apple_ips`, `inspect_binary_hardening`, `inspect_binary_layout`, `inspect_byte_entropy`, `inspect_devicetree`, `inspect_dwarf_units`, `inspect_elf_debug_link`, `inspect_elf_dependencies`, `inspect_elf_notes`, `inspect_elf_unwind_ranges`, `inspect_esp_nvs`, `inspect_file_strings`, `inspect_firmware_architecture_candidates`, `inspect_firmware_mmio`, `inspect_firmware_vector_table`, `inspect_kernel_build_config`, `inspect_kernel_module`, `inspect_macho`, `inspect_macho_function_starts`, `inspect_native_exports`, `inspect_native_initializers`, `inspect_pe_certificates`, `inspect_pe_imports`, `inspect_pe_load_config`, `inspect_pe_overlay`, `inspect_pe_resources`, `inspect_pe_unwind_ranges`, `inspect_plist`, `inspect_recorded_crash`, `inspect_signature`, `inspect_uniffi_library`, `inspect_windows_shortcut`, `inspect_with_objdump`, `list_architectures`, `list_cutter_sessions`, `observe_native_calls`, `observe_native_ui`, `rizin_debug_command`, `rizin_debug_session_status`, `sample_windows_process`, `start_gdb_session`, `start_rizin_debug_session`

### artifact (37)

`audit_release_exposure`, `compare_wasm_interfaces`, `decode_interface_builder`, `decode_signal_recording`, `extract_artifact`, `inspect_apk_signature`, `inspect_artifact`, `inspect_asset_catalog`, `inspect_baml`, `inspect_deb_package`, `inspect_desktop_application`, `inspect_erlang_beam`, `inspect_evm_interface`, `inspect_go_binary`, `inspect_gpu_code_objects`, `inspect_il2cpp_metadata`, `inspect_jvm_members`, `inspect_keyed_archive`, `inspect_labview_artifact`, `inspect_maven_gradle_metadata`, `inspect_model_artifact`, `inspect_nuget_nupkg`, `inspect_oci_image_layout`, `inspect_packet_capture`, `inspect_packet_fields`, `inspect_python_pyc`, `inspect_python_wheel`, `inspect_rust_binary`, `inspect_signal_decoders`, `inspect_sqlite_database`, `inspect_v8_code_cache`, `inspect_vsix_package`, `inspect_wasm_artifact`, `inspect_yara_matches`, `map_solidity_source`, `trace_dylib_resolution`, `verify_solidity_metadata`

### managed (9)

`compare_managed_members`, `import_managed_reconstruction`, `inspect_managed_artifact`, `inspect_managed_members`, `inspect_managed_native_boundaries`, `inventory_managed_features`, `project_managed_application_graph`, `recover_protobuf_descriptors`, `verify_managed_native_boundaries`

### firmware (2)

`extract_firmware`, `inspect_firmware_regions`

### uefi (3)

`extract_uefi_firmware`, `inspect_uefi_firmware`, `inspect_uefi_nvram`

### android (6)

`inspect_android_class`, `inspect_android_jni_bindings`, `inspect_android_method`, `inspect_android_package`, `search_android_classes`, `trace_android_references`

### pcap (2)

`inspect_pcap_capture`, `inspect_pcap_client`

### flutter (2)

`identify_flutter_build`, `inspect_dart_aot`

### frida (9)

`close_frida_session`, `frida_session_status`, `instrument_with_frida`, `list_frida_devices`, `list_frida_processes`, `load_frida_script`, `resume_frida_session`, `start_frida_session`, `unload_frida_script`

### apktool (2)

`decode_android_resources`, `inspect_apktool_client`

### jvm (2)

`decompile_jvm_artifact`, `inspect_jvm_decompiler`

### jeb (4)

`decompile_jeb_item`, `inspect_jeb_client`, `list_jeb_units`, `open_jeb_project`

### adb (24)

`capture_adb_screen`, `collect_adb_bugreport`, `inspect_adb_client`, `inspect_adb_device`, `inspect_adb_display`, `inspect_adb_package`, `inspect_adb_window`, `install_adb_package`, `list_adb_devices`, `list_adb_directory`, `list_adb_features`, `list_adb_packages`, `list_adb_processes`, `list_adb_services`, `pull_adb_file`, `pull_adb_package`, `push_adb_file`, `read_adb_logcat`, `read_adb_setting`, `resolve_adb_packages`, `start_adb_activity`, `start_adb_app`, `stop_adb_app`, `uninstall_adb_package`

### browser (12)

`analyze_web_bundle`, `capture_browser_scenario`, `capture_web_screenshot`, `compare_web_captures`, `compare_web_screenshots`, `discover_webmcp_tools`, `inspect_web_event_listeners`, `inspect_web_network_capture`, `inspect_web_page`, `list_browser_targets`, `observe_web_execution`, `observe_web_session`

### electron (6)

`analyze_javascript_application`, `capture_electron_scenario`, `inspect_electron_fuses`, `inspect_electron_page`, `list_electron_targets`, `reconcile_javascript_runtime`

### javascript-runtime (2)

`list_javascript_runtime_targets`, `observe_javascript_runtime`

### application (38)

`act_on_build_computer`, `build_reconstruction_obligation_ledger`, `check_build_task`, `close_build_computer`, `compare_application_versions`, `compare_javascript_export_shapes`, `compare_source_to_bundle`, `compare_static_and_observed_endpoints`, `evaluate_reconstruction_coverage`, `export_build_environment`, `export_environment_bundle`, `export_web_scripts`, `guided_workflows`, `inspect_analysis_settings`, `inspect_analysis_view`, `inspect_api_contract`, `inspect_cargo_manifest`, `inspect_evtx_archive`, `inspect_nettrace`, `inspect_ntfs_journal`, `inspect_playwright_trace`, `mark_build_checkpoint`, `measure_build_task`, `project_android_application_graph`, `project_apple_application_graph`, `project_harmony_application_graph`, `read_guidance_section`, `record_build_consent`, `recover_javascript_sources`, `search_guidance`, `start_build_capture`, `start_build_computer`, `stop_build_capture`, `trace_application_feature`, `trace_javascript_semantics`, `trace_web_module_imports`, `trace_web_source_location`, `update_analysis_settings`

### session (25)

`binary_session`, `build_call_path`, `capture_process_scenario`, `close_binary`, `cluster_artifacts`, `compare_artifacts`, `compare_bundles`, `compare_functions`, `compare_process_captures`, `correlate_static_and_runtime`, `export_evidence_bundle`, `find_changed_behavior`, `get_evidence_bundle`, `get_navigation_context`, `import_evidence_bundle`, `inspect_address_context`, `list_unknowns`, `match_native_functions`, `open_binary`, `open_bundle_resources`, `record_unknown`, `reset_investigation`, `update_unknown`, `verify_reconstruction`, `verify_unknown_resolution`

</details>

<details>
<summary>Primary CLI commands</summary>

`address-to-file-offset`, `analyze`, `analyze-javascript-application`, `analyze-web-bundle`, `annotate-native-function`, `audit-release-exposure`, `build-reconstruction-obligation-ledger`, `capabilities`, `capture-adb-screen`, `capture-browser-scenario`, `capture-desktop-application`, `capture-electron-scenario`, `capture-native-ui-scenario`, `capture-process`, `capture-web-screenshot`, `cluster-artifacts`, `collect-adb-bugreport`, `compare`, `compare-application-versions`, `compare-artifacts`, `compare-javascript-export-shapes`, `compare-managed-members`, `compare-process-captures`, `compare-source-to-bundle`, `compare-static-and-observed-endpoints`, `compare-wasm-interfaces`, `compare-web-captures`, `compare-web-screenshots`, `config`, `cutter-command`, `debug-with-gdb`, `debug-with-rizin`, `decode-android-resources`, `decode-interface-builder`, `decode-signal-recording`, `decompile`, `decompile-all`, `decompile-jeb-item`, `decompile-jvm-artifact`, `define-native-data-types`, `demangle-swift`, `describe-desktop-application-task`, `discover-webmcp-tools`, `doctor`, `environment-build`, `environment-compare`, `environment-export`, `environment-serve`, `evaluate-reconstruction-coverage`, `evidence-export`, `evidence-import`, `execute-rizin-command`, `export-desktop-application`, `export-web-scripts`, `extract-artifact`, `extract-firmware`, `extract-uefi-firmware`, `function`, `guidance`, `guided-workflows`, `identify-flutter-build`, `identify-native-toolchain`, `import-managed-reconstruction`, `import-reference-source`, `inspect`, `inspect-adb-client`, `inspect-adb-device`, `inspect-adb-display`, `inspect-adb-package`, `inspect-adb-window`, `inspect-analysis-view`, `inspect-android-class`, `inspect-android-jni-bindings`, `inspect-android-method`, `inspect-android-package`, `inspect-api-contract`, `inspect-apk-signature`, `inspect-apktool-client`, `inspect-apple-ips`, `inspect-artifact`, `inspect-asset-catalog`, `inspect-baml`, `inspect-binary-hardening`, `inspect-binary-layout`, `inspect-byte-entropy`, `inspect-dart-aot`, `inspect-deb-package`, `inspect-desktop-application`, `inspect-desktop-application-state`, `inspect-devicetree`, `inspect-dwarf-units`, `inspect-electron-fuses`, `inspect-electron-page`, `inspect-elf-debug-link`, `inspect-elf-dependencies`, `inspect-elf-notes`, `inspect-elf-unwind-ranges`, `inspect-erlang-beam`, `inspect-esp-nvs`, `inspect-evidence-bundle`, `inspect-evm-interface`, `inspect-evtx-archive`, `inspect-file-strings`, `inspect-firmware-architecture-candidates`, `inspect-firmware-mmio`, `inspect-firmware-regions`, `inspect-firmware-vector-table`, `inspect-go-binary`, `inspect-gpu-code-objects`, `inspect-il2cpp-metadata`, `inspect-jeb-client`, `inspect-jvm-decompiler`, `inspect-jvm-members`, `inspect-kernel-build-config`, `inspect-kernel-module`, `inspect-keyed-archive`, `inspect-labview-artifact`, `inspect-macho`, `inspect-macho-function-starts`, `inspect-managed-artifact`, `inspect-managed-members`, `inspect-managed-native-boundaries`, `inspect-maven-gradle-metadata`, `inspect-model-artifact`, `inspect-native-api`, `inspect-native-data-type`, `inspect-native-dispatch-metadata`, `inspect-native-exports`, `inspect-native-initializers`, `inspect-native-instruction`, `inspect-native-load-image`, `inspect-nettrace`, `inspect-ntfs-journal`, `inspect-nuget-nupkg`, `inspect-oci-image-layout`, `inspect-packet-capture`, `inspect-packet-fields`, `inspect-pcap-capture`, `inspect-pcap-client`, `inspect-pe-certificates`, `inspect-pe-imports`, `inspect-pe-load-config`, `inspect-pe-overlay`, `inspect-pe-resources`, `inspect-pe-unwind-ranges`, `inspect-playwright-trace`, `inspect-plist`, `inspect-procedure-hardware-instructions`, `inspect-python-pyc`, `inspect-python-wheel`, `inspect-recorded-crash`, `inspect-rust-binary`, `inspect-signal-decoders`, `inspect-signature`, `inspect-sqlite-database`, `inspect-uefi-firmware`, `inspect-uefi-nvram`, `inspect-uniffi-library`, `inspect-v8-code-cache`, `inspect-vsix-package`, `inspect-wasm-artifact`, `inspect-web-event-listeners`, `inspect-web-network-capture`, `inspect-web-page`, `inspect-windows-shortcut`, `inspect-with-objdump`, `inspect-yara-matches`, `install-adb-package`, `instructions`, `instrument-with-frida`, `inventory-managed-features`, `list-adb-devices`, `list-adb-directory`, `list-adb-features`, `list-adb-packages`, `list-adb-processes`, `list-adb-services`, `list-architectures`, `list-browser-targets`, `list-cutter-sessions`, `list-electron-targets`, `list-frida-devices`, `list-frida-processes`, `list-javascript-runtime-targets`, `list-jeb-units`, `list-objdump-architectures`, `list-procedures`, `map-solidity-source`, `match-native-functions`, `observe-javascript-runtime`, `observe-native-calls`, `observe-native-ui`, `observe-web-execution`, `observe-web-session`, `open-jeb-project`, `procedure-references`, `project-android-application-graph`, `project-apple-application-graph`, `project-harmony-application-graph`, `project-managed-application-graph`, `providers`, `pull-adb-file`, `pull-adb-package`, `push-adb-file`, `read-adb-logcat`, `read-adb-setting`, `read-bytes`, `reconcile-javascript-runtime`, `recover-javascript-sources`, `recover-protobuf-descriptors`, `resolve-adb-packages`, `resolve-native-call-targets`, `sample-windows-process`, `search`, `search-android-classes`, `search-bytes`, `search-instructions`, `setup`, `start-adb-activity`, `start-adb-app`, `stop-adb-app`, `trace`, `trace-android-references`, `trace-application-feature`, `trace-dylib-resolution`, `trace-javascript-semantics`, `trace-native-ui-action`, `trace-native-values`, `trace-web-module-imports`, `trace-web-source-location`, `uninstall`, `uninstall-adb-package`, `update`, `validate-browser-scenario`, `verify-managed-native-boundaries`, `verify-solidity-metadata`, `xrefs`

</details>

<details>
<summary>Declared providers</summary>

`Android Debug Bridge`, `REA aioquic qlog capture adapter`, `REA APK signature reader`, `Apktool`, `Binwalk`, `REA byte entropy`, `Cutter Python plugin`, `REA Electron fuse reader`, `REA EVM interface adapter`, `REA Fiddler SAZ capture adapter`, `REA file strings`, `Flutter build identification`, `Frida`, `Ghidra`, `GNU GDB`, `REA Go build-information reader`, `REA static GPU code-object reader`, `REA HAR capture adapter`, `Hopper Disassembler`, `IDA MCP adapter`, `REA IL2CPP global-metadata reader`, `JADX headless`, `JEB`, `Kuna`, `REA offline native mitmproxy adapter`, `REA model header reader`, `macOS native inspection utilities`, `Native UI Observation`, `Native Windows runtime utilities`, `objdump command`, `Packet capture analysis`, `REA pwntools ELF adapter`, `REA analysis view projection`, `REA Android application workflows`, `REA Apple application workflows`, `REA Apple IPS parser`, `REA safe artifact graph provider`, `REA WPF BAML reader`, `REA binary hardening parser`, `REA Chrome DevTools Protocol observation provider`, `REA Electron file-page CDP observation provider`, `REA Debian package reader`, `REA flattened devicetree parser`, `REA managed static analysis provider`, `REA managed-code workflows`, `REA DWARF compile-unit parser`, `REA ELF debug-link parser`, `REA ELF dependency parser`, `REA ELF note parser`, `REA ELF unwind range parser`, `REA Erlang BEAM reader`, `REA ESP-IDF NVS partition decoder`, `REA firmware architecture candidate scanner`, `REA firmware MMIO access disassembler`, `REA firmware vector table decoder`, `REA HarmonyOS application workflows`, `REA JavaScript application analyzer`, `REA JavaScript application workflows`, `REA JavaScript runtime reconciliation`, `REA kernel build config parser`, `REA kernel module parser`, `REA LabVIEW RSRC parser`, `REA Mach-O function-start parser`, `REA managed feature inventory`, `REA Maven POM and Gradle module metadata reader`, `REA PE/ELF export table reader`, `REA ELF and Mach-O initializer parser`, `REA native toolchain marker search`, `REA NuGet nupkg reader`, `REA OCI image layout reader`, `REA PE certificate parser`, `REA PE import parser`, `REA PE TLS/load-config parser`, `REA PE overlay parser`, `REA PE resource parser`, `REA PE x64 exception-directory parser`, `REA Playwright browser scenario capture provider`, `REA Playwright active Electron observation provider`, `REA managed protobuf descriptor recovery`, `REA CPython pyc parser`, `REA Python wheel reader`, `REA release exposure audit`, `REA offline Solidity metadata verifier`, `REA offline Solidity source mapper`, `REA UEFI firmware parser`, `REA UniFFI library reader`, `REA V8 code cache reader`, `REA passive Node/Electron V8 Inspector provider`, `REA VS Code vsix reader`, `REA captured module relationship trace`, `REA captured script export`, `REA captured source-map point trace`, `REA Windows shortcut parser`, `Rizin`, `Rizin debugger`, `REA Rust dependency reader`, `REA sigrok recording adapter`, `REA SQLite database inspector`, `REA TShark capture adapter`, `Unblob`, `Vineflower`, `REA WABT artifact adapter`, `Wakaru`, `yara command`

</details>

<details>
<summary>Agent and client registrations</summary>

Claude Code, Claude Desktop, Codex, Cursor, CodeBuddy, Cline CLI, Gemini CLI, Windsurf, Devin, OpenCode, Antigravity, GitHub Copilot, Command Code, Qwen Code, Kimi Code, VS Code (Local harness), Trae, WorkBuddy, LM Studio, Grok Build, OMP, Pi, Hermes, Qoder, Factory Droid, ZCode, DeepSeek Harness, FreeBuff, Cline VS Code extension, Cline in VS Code Insiders, Cline in VSCodium, Cline in Cursor, Cline in Windsurf, Kiro, Mastra Code, Zed, Amp, MCPorter, fx, Junie, Goose, Kilo Code, Muse Code, Mistral Vibe CLI, Grok Bot.

</details>

<details>
<summary>Declared npm dependencies and GitHub workflow files</summary>

### Runtime dependencies (44)

`@babel/parser`, `@babel/types`, `@bufbuild/protobuf`, `@clack/prompts`, `@jridgewell/trace-mapping`, `@lydell/node-pty`, `@modelcontextprotocol/client`, `@modelcontextprotocol/server`, `@msgpack/msgpack`, `@napi-rs/lzma`, `@toon-format/toon`, `@xmldom/xmldom`, `@xterm/addon-serialize`, `@xterm/headless`, `@zip.js/zip.js`, `ajv`, `ajv-formats`, `canonicalize`, `cborg`, `cross-spawn`, `diff`, `evmole`, `graphql`, `har-schema`, `ignore`, `isomorphic-git`, `jsonc-parser`, `lossless-json`, `lzma-purejs`, `openpgp`, `parse5`, `pino`, `playwright-core`, `plist`, `saxes`, `semver`, `smol-toml`, `stream-chain`, `stream-json`, `tokenx`, `write-file-atomic`, `ws`, `yaml`, `zod`

### Development dependencies (31)

`@babel/traverse`, `@electron/asar`, `@fast-check/vitest`, `@stryker-mutator/core`, `@stryker-mutator/typescript-checker`, `@stryker-mutator/vitest-runner`, `@types/node`, `@types/semver`, `@types/write-file-atomic`, `@types/ws`, `@vitest/coverage-v8`, `@vitest/istanbul-lib-report`, `husky`, `jscpd`, `knip`, `lint-staged`, `markdown-it`, `oxfmt`, `oxlint`, `oxlint-tsgolint`, `release-please`, `rolldown`, `shiki`, `tsrs`, `tsx`, `turbo`, `typescript`, `typescript-termux`, `typescript6`, `vitepress`, `vitest`

### Workflows (44)

`cache-retention.yml`, `ci-full-pr.yml`, `ci-timings.yml`, `ci.yml`, `codeql.yml`, `ghidra-bridge-sources.yml`, `labeler.yml`, `mutation.yml`, `nativeaot-fixtures.yml`, `nix.yml`, `pages.yml`, `pr-title.yml`, `real-agentenv.yml`, `real-android-metadata.yml`, `real-apk-signature.yml`, `real-binary-layout.yml`, `real-browser.yml`, `real-client-registration.yml`, `real-cutter.yml`, `real-evm-interface.yml`, `real-ghidra-windows.yml`, `real-go-binary.yml`, `real-hopper-linux.yml`, `real-hopper.yml`, `real-javascript-recovery.yml`, `real-jvm-archives.yml`, `real-jvm-class-identity.yml`, `real-jvm-source.yml`, `real-packet-capture.yml`, `real-recorded-crash.yml`, `real-rizin.yml`, `real-signal-recording.yml`, `real-termux.yml`, `real-web-network-captures.yml`, `real-web-runtime.yml`, `real-web-source-map.yml`, `release-abandon.yml`, `release-recovery.yml`, `release.yml`, `scorecard.yml`, `sqlite-runtime.yml`, `website-check.yml`, `website-contributors.yml`, `website-pages.yml`

</details>
