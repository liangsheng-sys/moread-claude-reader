# Generate the test host only in the disposable CI directory.
require 'xcodeproj'
project = Xcodeproj::Project.new('ReaderTest.xcodeproj')
host = project.new_target(:application, 'ReaderHost', :ios, '16.0')
test = project.new_target(:ui_test_bundle, 'Gestures', :ios, '16.0')
test.add_dependency(host)
[host, test].each do |target|
  target.source_build_phase.add_file_reference(project.main_group.new_file(target.name + '.swift'))
  target.build_configurations.each do |config|
    settings = config.build_settings
    settings['SWIFT_VERSION'] = '5.0'
    settings['GENERATE_INFOPLIST_FILE'] = 'YES'
    settings['PRODUCT_BUNDLE_IDENTIFIER'] = 'org.moread.test.' + target.name
    settings['TARGETED_DEVICE_FAMILY'] = '1'
    settings['TEST_TARGET_NAME'] = host.name if target == test
  end
end
project.save
scheme = Xcodeproj::XCScheme.new
scheme.configure_with_targets(host, test, launch_target: true)
scheme.save_as(project.path, host.name)
