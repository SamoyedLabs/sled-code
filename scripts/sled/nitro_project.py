"""Prepare Nitro's Xcode project for a signed archive, without the xcodeproj gem.

An extension needs its own App ID and distribution profile. One without a profile is left out of
the app instead of failing the archive; the app hides what depends on it (`hasWidgetExtension`).
"""
import plistlib
import subprocess

APP = 'com.apple.product-type.application'
EXTENSION = 'com.apple.product-type.app-extension'


def release_settings(objects, target):
    configurations = objects[target['buildConfigurationList']]['buildConfigurations']
    release, = (objects[key]['buildSettings'] for key in configurations if objects[key]['name'] == 'Release')
    return release


def extension_bundles(objects):
    """Release bundle identifier of every extension target, by target object."""
    return {key: release_settings(objects, value)['PRODUCT_BUNDLE_IDENTIFIER']
            for key, value in objects.items()
            if value['isa'] == 'PBXNativeTarget' and value['productType'] == EXTENSION}


def sign(project, certificate, profile, extension_profiles):
    """Give every target its profile and drop the extensions that have none. Returns the dropped ones."""
    objects = project['objects']
    bundles = extension_bundles(objects)
    unknown = set(extension_profiles) - set(bundles.values())
    if unknown:
        raise ValueError('Profiles for extensions the project does not have: ' + ', '.join(sorted(unknown)))
    dropped = {key for key, bundle in bundles.items() if bundle not in extension_profiles}
    products = {objects[key]['productReference'] for key in dropped}
    root = objects[project['rootObject']]
    root['targets'] = [key for key in root['targets'] if key not in dropped]
    for value in list(objects.values()):
        if value['isa'] == 'PBXNativeTarget':
            value['dependencies'] = [key for key in value.get('dependencies', [])
                                     if objects[key].get('target') not in dropped]
        elif value['isa'] == 'PBXCopyFilesBuildPhase':
            value['files'] = [key for key in value['files']
                              if objects[key].get('fileRef') not in products]
    for key in root['targets']:
        target = objects[key]
        if target.get('productType') not in (APP, EXTENSION):
            continue
        settings = release_settings(objects, target)
        settings.update(CODE_SIGN_STYLE='Manual', CODE_SIGN_IDENTITY=certificate,
                        PROVISIONING_PROFILE_SPECIFIER=extension_profiles[bundles[key]] if key in bundles else profile)
    return sorted(bundles[key] for key in dropped)


def sign_project(xcodeproj, certificate, profile, extension_profiles):
    path = xcodeproj / 'project.pbxproj'
    project = plistlib.loads(subprocess.check_output(['plutil', '-convert', 'xml1', '-o', '-', str(path)]))
    dropped = sign(project, certificate, profile, extension_profiles)
    path.write_bytes(plistlib.dumps(project))
    return dropped
