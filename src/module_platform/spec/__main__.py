import json

from module_platform.spec.models import schema

# `python -m module_platform.spec > spec/v1alpha1/organization.schema.json`
print(json.dumps(schema(), indent=2))
